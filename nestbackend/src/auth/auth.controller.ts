import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { requestLimit } from '../common/user-throttler.guard';
import { Role } from '../generated/prisma/enums';
import { AuthService } from './auth.service';
import { CurrentUser } from './current-user.decorator';
import { ChangePasswordDto } from './dto/change-password.dto';
import {
  ConfirmEmailDto,
  ResendConfirmationDto,
} from './dto/confirm-email.dto';
import { LoginDto } from './dto/login.dto';
import { ForgotPasswordDto, ResetPasswordDto } from './dto/password-reset.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { RegisterDto } from './dto/register.dto';
import { SecondFactorDto, TotpCodeDto } from './dto/totp.dto';
import { UpdateProfileDto, UploadAvatarDto } from './dto/update-profile.dto';
import { EmailConfirmationService } from './email-confirmation.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { PasswordResetService } from './password-reset.service';
import { Roles } from './roles.decorator';
import { RolesGuard } from './roles.guard';

const REFRESH_COOKIE = 'storepilot_rt';
const REFRESH_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function readRefreshCookie(req: Request): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [rawName, ...rest] = part.trim().split('=');
    if (rawName === REFRESH_COOKIE) {
      return decodeURIComponent(rest.join('='));
    }
  }
  return undefined;
}

/** Browsers drop secure cookies on plain http, such as a shop's own network. */
function useSecureCookie() {
  return (
    process.env.NODE_ENV === 'production' &&
    !process.env.FRONTEND_ORIGIN?.startsWith('http://')
  );
}

function setRefreshCookie(res: Response, token: string) {
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: useSecureCookie(),
    path: '/api/auth',
    maxAge: REFRESH_COOKIE_MAX_AGE_MS,
  });
}

function clearRefreshCookie(res: Response) {
  res.clearCookie(REFRESH_COOKIE, {
    httpOnly: true,
    sameSite: 'lax',
    secure: useSecureCookie(),
    path: '/api/auth',
  });
}

/**
 * Browsers keep the refresh token only in the HttpOnly cookie, where scripts
 * cannot read it. They always send Origin here; other clients get it in the body.
 */
function sendSession<T extends { refreshToken: string }>(
  req: Request,
  res: Response,
  session: T,
): Omit<T, 'refreshToken'> & { refreshToken?: string } {
  setRefreshCookie(res, session.refreshToken);
  return req.headers.origin ? { ...session, refreshToken: undefined } : session;
}

const authThrottle = {
  default: {
    ttl: 60_000,
    limit: () => requestLimit(process.env.AUTH_THROTTLE_LIMIT, 15),
  },
};

// Public handlers do not authenticate the bearer. Use the proxy-aware client IP.
function publicThrottle(limit = authThrottle.default.limit) {
  return Throttle({
    default: {
      ttl: 60_000,
      limit,
      getTracker: (req) => (typeof req.ip === 'string' ? req.ip : 'unknown'),
    },
  });
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly passwordResetService: PasswordResetService,
    private readonly emailConfirmation: EmailConfirmationService,
  ) {}

  @publicThrottle()
  @Post('register')
  async register(
    @Body() registerDto: RegisterDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const response = await this.authService.register(registerDto);
    if ('confirmationRequired' in response) return response;
    return sendSession(req, res, response);
  }

  @publicThrottle()
  @Post('login')
  async login(
    @Body() loginDto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const response = await this.authService.login(loginDto);
    return sendSession(req, res, response);
  }

  @publicThrottle(() => requestLimit(process.env.REFRESH_THROTTLE_LIMIT, 120))
  @Post('refresh')
  async refresh(
    @Body() refreshTokenDto: RefreshTokenDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const token = refreshTokenDto.refreshToken ?? readRefreshCookie(req);
    const response = await this.authService.refresh({ refreshToken: token });
    return sendSession(req, res, response);
  }

  @publicThrottle()
  @HttpCode(HttpStatus.ACCEPTED)
  @Post('forgot-password')
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.passwordResetService.requestReset(dto.email);
  }

  @publicThrottle()
  @HttpCode(HttpStatus.OK)
  @Post('reset-password')
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.passwordResetService.resetPassword(dto);
  }

  @publicThrottle()
  @HttpCode(HttpStatus.ACCEPTED)
  @Post('resend-confirmation')
  resendConfirmation(@Body() dto: ResendConfirmationDto) {
    return this.emailConfirmation.request(dto.email);
  }

  @publicThrottle()
  @HttpCode(HttpStatus.OK)
  @Post('confirm-email')
  confirmEmail(@Body() dto: ConfirmEmailDto) {
    return this.emailConfirmation.confirm(dto.token);
  }

  @publicThrottle(() => requestLimit(process.env.API_THROTTLE_LIMIT, 120))
  @Post('logout')
  async logout(
    @Body() refreshTokenDto: RefreshTokenDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const token = refreshTokenDto.refreshToken ?? readRefreshCookie(req);
    const result = await this.authService.logout({ refreshToken: token });
    clearRefreshCookie(res);
    return result;
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post('logout-all')
  async logoutAll(
    @CurrentUser() user: CurrentUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.logoutAll(user.userId);
    clearRefreshCookie(res);
    return result;
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Throttle(authThrottle)
  @Patch('password')
  async changePassword(
    @CurrentUser() user: CurrentUser,
    @Body() dto: ChangePasswordDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const response = await this.authService.changePassword(user.userId, dto);
    return sendSession(req, res, response);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get('sessions')
  sessions(@CurrentUser() user: CurrentUser) {
    return this.authService.listSessions(user.userId);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Delete('sessions/:id')
  revokeSession(
    @CurrentUser() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.authService.revokeSession(user.userId, id);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get('me')
  me(@CurrentUser() user: CurrentUser) {
    return this.authService.getProfile(user.userId);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Patch('profile')
  updateProfile(
    @CurrentUser() user: CurrentUser,
    @Body() dto: UpdateProfileDto,
  ) {
    return this.authService.updateProfile(user.userId, dto);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('avatar')
  uploadAvatar(@CurrentUser() user: CurrentUser, @Body() dto: UploadAvatarDto) {
    return this.authService.uploadAvatar(user.userId, dto.dataUrl);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Throttle(authThrottle)
  @Post('2fa/setup')
  setupTotp(@CurrentUser() user: CurrentUser) {
    return this.authService.setupTotp(user.userId);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Throttle(authThrottle)
  @Post('2fa/enable')
  enableTotp(@CurrentUser() user: CurrentUser, @Body() dto: TotpCodeDto) {
    return this.authService.enableTotp(user.userId, dto.code);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Throttle(authThrottle)
  @Post('2fa/disable')
  disableTotp(@CurrentUser() user: CurrentUser, @Body() dto: SecondFactorDto) {
    return this.authService.disableTotp(user.userId, dto.code);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get('2fa/recovery-codes')
  countRecoveryCodes(@CurrentUser() user: CurrentUser) {
    return this.authService.countRecoveryCodes(user.userId);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Throttle(authThrottle)
  @Post('2fa/recovery-codes')
  replaceRecoveryCodes(
    @CurrentUser() user: CurrentUser,
    @Body() dto: SecondFactorDto,
  ) {
    return this.authService.replaceRecoveryCodes(user.userId, dto.code);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @Get('management')
  managementOnly(@CurrentUser() user: CurrentUser) {
    return {
      message: 'Protected management route',
      user,
    };
  }
}
