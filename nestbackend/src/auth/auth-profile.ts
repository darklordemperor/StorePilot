import { BadRequestException } from '@nestjs/common';
import { PUBLIC_USER_SELECT } from '../common/constants/prisma-selects';
import {
  deleteReplacedImage,
  saveImageReference,
} from '../common/image-upload.util';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateProfileDto } from './dto/update-profile.dto';

export class AuthProfile {
  constructor(private readonly prisma: PrismaService) {}
  async getProfile(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: PUBLIC_USER_SELECT,
    });

    return user;
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    const data: { name?: string | null; avatarUrl?: string | null } = {};
    if (dto.name !== undefined) {
      const trimmed = dto.name.trim();
      data.name = trimmed.length > 0 ? trimmed : null;
    }
    if (dto.avatarUrl !== undefined) {
      if (dto.avatarUrl === null || dto.avatarUrl.trim() === '') {
        data.avatarUrl = null;
      } else {
        const trimmedUrl = dto.avatarUrl.trim();
        const isSafeUrl =
          /^https:\/\/[^\s]+$/i.test(trimmedUrl) ||
          /^\/api\/auth\/avatars\/[a-zA-Z0-9_-]+\.(png|jpg|webp)$/.test(
            trimmedUrl,
          );
        if (!isSafeUrl) {
          throw new BadRequestException(
            'Profile image URL must be an https:// URL or uploaded avatar path',
          );
        }
        data.avatarUrl = trimmedUrl;
      }
    }

    return this.saveProfile(userId, data);
  }

  async uploadAvatar(userId: string, dataUrl: string) {
    return saveImageReference(
      {
        id: userId,
        dataUrl,
        subdir: 'avatars',
        publicPrefix: '/api/auth/avatars',
        label: 'Profile image',
      },
      (avatarUrl) => this.saveProfile(userId, { avatarUrl }),
      (avatarUrl) => this.prisma.user.count({ where: { avatarUrl } }),
    );
  }

  private async saveProfile(
    userId: string,
    data: { name?: string | null; avatarUrl?: string | null },
  ) {
    const previous =
      data.avatarUrl === undefined
        ? null
        : await this.prisma.user.findUnique({
            where: { id: userId },
            select: { avatarUrl: true },
          });
    const user = await this.prisma.user.update({
      where: { id: userId },
      data,
      select: PUBLIC_USER_SELECT,
    });
    await deleteReplacedImage({
      id: userId,
      previousUrl: previous?.avatarUrl,
      currentUrl: user.avatarUrl,
      subdir: 'avatars',
      publicPrefix: '/api/auth/avatars',
      countUses: (avatarUrl) =>
        this.prisma.user.count({ where: { avatarUrl } }),
    });
    return user;
  }
}
