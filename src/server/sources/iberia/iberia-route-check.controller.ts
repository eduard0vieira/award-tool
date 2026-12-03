import { Body, Controller, HttpCode, Post } from "@nestjs/common";
import { IberiaRouteCheckDto } from "./iberia-route-check.dto.ts";
import { IberiaRouteCheck } from "./iberia-route-check.service.ts";

@Controller("api/iberia")
export class IberiaRouteCheckController {
  constructor(private readonly routeCheck: IberiaRouteCheck) {}

  @Post("route-check")
  @HttpCode(200)
  check(@Body() body: IberiaRouteCheckDto) {
    return this.routeCheck.check(body);
  }
}
