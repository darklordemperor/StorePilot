import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import { ChangePasswordDto } from './dto/change-password.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { RegisterDto } from './dto/register.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { EmailConfirmationService } from './email-confirmation.service';
import { AuthSessions } from './auth-sessions';
import { AuthFactors } from './auth-factors';
import { AuthProfile } from './auth-profile';
import { AuthCredentials } from './auth-credentials';

@Injectable()
export class AuthService {
  private readonly sessions: AuthSessions;
  private readonly factors: AuthFactors;
  private readonly profile: AuthProfile;
  private readonly credentials: AuthCredentials;
  constructor(
    prisma: PrismaService,
    jwtService: JwtService,
    emailConfirmation: EmailConfirmationService,
  ) {
    this.sessions = new AuthSessions(prisma, jwtService);
    this.factors = new AuthFactors(prisma);
    this.profile = new AuthProfile(prisma);
    this.credentials = new AuthCredentials(
      prisma,
      emailConfirmation,
      this.sessions,
    );
  }

  refresh(refreshTokenDto: RefreshTokenDto) {
    return this.sessions.refresh(refreshTokenDto);
  }

  logout(refreshTokenDto: RefreshTokenDto) {
    return this.sessions.logout(refreshTokenDto);
  }

  logoutAll(userId: string) {
    return this.sessions.logoutAll(userId);
  }

  listSessions(userId: string) {
    return this.sessions.listSessions(userId);
  }

  revokeSession(userId: string, sessionId: string) {
    return this.sessions.revokeSession(userId, sessionId);
  }

  setupTotp(userId: string) {
    return this.factors.setupTotp(userId);
  }

  enableTotp(userId: string, code: string) {
    return this.factors.enableTotp(userId, code);
  }

  countRecoveryCodes(userId: string) {
    return this.factors.countRecoveryCodes(userId);
  }

  replaceRecoveryCodes(userId: string, code: string) {
    return this.factors.replaceRecoveryCodes(userId, code);
  }

  disableTotp(userId: string, code: string) {
    return this.factors.disableTotp(userId, code);
  }

  getProfile(userId: string) {
    return this.profile.getProfile(userId);
  }

  updateProfile(userId: string, dto: UpdateProfileDto) {
    return this.profile.updateProfile(userId, dto);
  }

  uploadAvatar(userId: string, dataUrl: string) {
    return this.profile.uploadAvatar(userId, dataUrl);
  }

  register(registerDto: RegisterDto) {
    return this.credentials.register(registerDto);
  }

  login(loginDto: LoginDto) {
    return this.credentials.login(loginDto);
  }

  changePassword(userId: string, dto: ChangePasswordDto) {
    return this.credentials.changePassword(userId, dto);
  }
}
