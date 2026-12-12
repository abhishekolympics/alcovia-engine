import { Body, Controller, Get, Headers, Param, Post, Res, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { Response } from 'express';
import { AppService } from './app.service';
import { OnboardingService } from './onboarding.service';

@Controller('public')
@UseGuards(ThrottlerGuard)
export class PublicController {
  constructor(private readonly onboarding: OnboardingService) {}

  @Get('onboarding/:token')
  view(@Param('token') token: string) {
    return this.onboarding.view(token);
  }

  @Post('onboarding/:token')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  submit(@Param('token') token: string, @Body() body: unknown) {
    return this.onboarding.submit(token, body);
  }

  @Get('apk/:token')
  async apk(@Param('token') token: string, @Res() res: Response) {
    res.redirect(302, await this.onboarding.apkRedirect(token));
  }
}

/** What the student app talks to. In the demo, the "app" is the /app page of the admin build. */
@Controller('app')
@UseGuards(ThrottlerGuard)
export class AppController {
  constructor(private readonly app: AppService) {}

  @Post('login')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  login(@Body() body: { phone: string; otp: string }) {
    return this.app.login(body?.phone, body?.otp);
  }

  @Get('me')
  async me(@Headers('authorization') auth?: string) {
    return this.app.me(await this.app.studentFromSession(auth));
  }

  @Post('answers')
  async answer(@Headers('authorization') auth: string | undefined, @Body() body: { questionId: string; value: unknown }) {
    return this.app.answer(await this.app.studentFromSession(auth), body?.questionId, body?.value);
  }

  @Post('study-log')
  async studyLog(@Headers('authorization') auth: string | undefined, @Body() body: { minutes: number; note?: string }) {
    return this.app.logStudy(await this.app.studentFromSession(auth), Number(body?.minutes), body?.note);
  }
}
