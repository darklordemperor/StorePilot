import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { AuthAvatarsController } from './auth-avatars.controller';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { resolveJwtKeyring } from './jwt-keyring';
import { EmailConfirmationService } from './email-confirmation.service';
import { JwtStrategy } from './jwt.strategy';
import { PasswordResetService } from './password-reset.service';

@Module({
  imports: [
    PassportModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const keyring = resolveJwtKeyring(
          configService.get<string>('JWT_KEYS'),
          configService.get<string>('JWT_SECRET'),
        );
        return {
          secret: keyring.active.secret,
          signOptions: { expiresIn: '1d', keyid: keyring.active.kid },
        };
      },
    }),
  ],
  controllers: [AuthAvatarsController, AuthController],
  providers: [
    AuthService,
    EmailConfirmationService,
    JwtStrategy,
    PasswordResetService,
  ],
  exports: [JwtModule],
})
export class AuthModule {}
