import { after } from "next/server";
import { deliverIntakeReceipt, respondToLead } from "@/lib/lead-intake/intake";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return respondToLead(request, {
    scheduleReceipt(receipt) {
      after(async () => {
        await deliverIntakeReceipt(receipt);
      });
    },
  });
}
