import { Body, Controller, Get, HttpCode, HttpException, Post, Query, Req } from "@nestjs/common";
import type { Request } from "express";
import { CreateAlertDto } from "../alerts/create-alert.dto.ts";
import { actorOf } from "../auth/actor.ts";
import { PartnerProgramsQueryDto } from "./partner-programs-query.dto.ts";
import { PortalService, type PortalResult } from "./portal.service.ts";
import { ResendQueryDto } from "./resend-query.dto.ts";

const DEFAULT_DAYS = 7;

function unwrap<T>(result: PortalResult<T>): T {
  if (result.kind === "ok") return result.value;
  if (result.kind === "not_configured") throw new HttpException(result.reason, 503);
  throw new HttpException(`Não foi possível falar com o portal de alertas. ${result.reason}`, 502);
}

@Controller("api/portal")
export class PortalController {
  constructor(private readonly portal: PortalService) {}

  @Get("resend")
  async resend(@Query() query: ResendQueryDto) {
    return unwrap(await this.portal.resendList(query.days ?? DEFAULT_DAYS));
  }

  @Get("programs")
  async programs(@Query() query: PartnerProgramsQueryDto) {
    const operators = query.operators ? query.operators.split(",") : [];
    return { airlines: unwrap(await this.portal.partnerPrograms({ ...query, operators })) };
  }

  @Post("sent")
  @HttpCode(200)
  async sent(@Body() body: CreateAlertDto, @Req() req: Request) {
    return unwrap(await this.portal.markSent(body, actorOf(req)));
  }
}
