import { Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import { env } from '../env';
import { hmacBase64Url, sha256 } from '../common/tokens';

/**
 * Onboarding and APK links.
 * token = HMAC(secret, purpose:studentId:version): 256 bits, unguessable, and re-derivable so every
 * reminder carries the same working link. Only sha256(token) is stored, which is what we look up by.
 * Rotating = bumping `version`; the old token stops resolving immediately.
 */
@Injectable()
export class LinkService {
  token(purpose: 'onboard' | 'apk', studentId: Types.ObjectId | string, version = 1) {
    return hmacBase64Url(env.linkSecret, `${purpose}:${String(studentId)}:${version}`);
  }

  hash(token: string) {
    return sha256(token);
  }

  newOnboardingLink(studentId: Types.ObjectId, version: number, now: Date, ttlHours: number) {
    return {
      version,
      tokenHash: this.hash(this.token('onboard', studentId, version)),
      expiresAt: new Date(now.getTime() + ttlHours * 3600_000),
      openedAt: null,
    };
  }

  onboardingUrl(studentId: Types.ObjectId | string, version: number) {
    return `${env.publicBaseUrl}/onboard/${this.token('onboard', studentId, version)}`;
  }

  newApkLink(studentId: Types.ObjectId) {
    return { tokenHash: this.hash(this.token('apk', studentId)), clickedAt: null };
  }

  apkUrl(studentId: Types.ObjectId | string) {
    return `${env.publicBaseUrl}/api/public/apk/${this.token('apk', studentId)}`;
  }
}
