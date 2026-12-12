import { Controller, Headers, HttpCode, Post, RawBodyRequest, Req, UnauthorizedException } from '@nestjs/common';
import { Request } from 'express';
import { sha256 } from '../common/tokens';
import { PaymentsService } from './payments.service';

@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('razorpay')
  @HttpCode(200)
  async razorpay(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-razorpay-signature') signature?: string,
    @Headers('x-razorpay-event-id') eventIdHeader?: string,
  ) {
    if (!this.payments.verifySignature(req.rawBody, signature)) throw new UnauthorizedException('Invalid signature');
    const body = JSON.parse(req.rawBody!.toString('utf8'));
    const eventId = eventIdHeader || sha256(req.rawBody!.toString('utf8'));
    return this.payments.handle(eventId, body);
  }
}
