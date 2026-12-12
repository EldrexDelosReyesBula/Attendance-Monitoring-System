import { NextRequest } from "next/server";

import {
  handleMintInvitation,
  mintInvitationProbe,
} from "@/lib/server/operator-invite";

/** OnePass first callback when minting operator invitations (HMAC-signed). */
export async function POST(request: NextRequest) {
  return handleMintInvitation(request);
}

export async function GET() {
  return mintInvitationProbe();
}
