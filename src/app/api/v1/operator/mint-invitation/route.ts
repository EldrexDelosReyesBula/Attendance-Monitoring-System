import { NextRequest } from "next/server";

import {
  handleMintInvitation,
  mintInvitationProbe,
} from "@/lib/server/operator-invite";

/** OnePass callback: mint an operator invitation URL (HMAC-signed). */
export async function POST(request: NextRequest) {
  return handleMintInvitation(request);
}

export async function GET() {
  return mintInvitationProbe();
}
