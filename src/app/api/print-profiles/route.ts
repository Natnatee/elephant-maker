import { handlePrintProfiles } from "@/lib/print-profile-server";
export function GET(request: Request) { return handlePrintProfiles(request, "list"); }
export function POST(request: Request) { return handlePrintProfiles(request, "create"); }
