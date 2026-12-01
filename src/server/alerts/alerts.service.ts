import { Injectable } from "@nestjs/common";
import { generateAlert, type GeneratedAlert } from "../../outputs/alerts.ts";
import { config } from "../config.ts";
import { alertRequestFrom } from "./alert-request.ts";
import { CreateAlertDto } from "./create-alert.dto.ts";

@Injectable()
export class AlertsService {
  create(request: CreateAlertDto): Promise<GeneratedAlert> {
    const { credentials, port } = config;
    return generateAlert(alertRequestFrom(request), {
      // The alert is rendered by loading this same server's portal, behind the same Basic Auth.
      baseUrl: `http://localhost:${port}`,
      ...(credentials ? { authUser: credentials.user, authPass: credentials.pass } : {}),
    });
  }
}
