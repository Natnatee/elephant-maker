import { handlePrintProfiles } from "@/lib/print-profile-server";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) { return handlePrintProfiles(request, "get", (await context.params).id); }
export async function PUT(request: Request, context: Context) { return handlePrintProfiles(request, "update", (await context.params).id); }
export async function DELETE(request: Request, context: Context) { return handlePrintProfiles(request, "delete", (await context.params).id); }
