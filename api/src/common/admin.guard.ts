import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { env } from '../env';
import { safeEqual } from './tokens';

/** v1 admin auth: one shared bearer token. Per-user accounts + roles are a listed v1 cut. */
@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const header: string = req.headers['authorization'] ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token || !safeEqual(token, env.adminToken)) throw new UnauthorizedException('Admin token required');
    return true;
  }
}
