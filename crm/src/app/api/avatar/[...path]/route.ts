import { NextResponse, type NextRequest } from "next/server";
import { currentTeamMember } from "@/lib/auth/member";
import { AVATAR_BUCKET, contentTypeOfPath, isAvatarPath } from "@/lib/profile/avatar";
import { createServerSupabaseClient } from "@/lib/supabase/server";

// GET /api/avatar/<user id>/avatar-v<number>.<ext>
// A team member's profile picture, from the private `avatars` bucket, read as the signed-in person
// (the bucket's policy lets the team see each other's pictures and nobody else). Every upload has a
// new file name, so a picture at a given URL never changes and the browser may keep it.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const path = (await params).path.join("/");
  if (!isAvatarPath(path)) return NextResponse.json({ error: "That picture wasn't found." }, { status: 404 });
  if (!(await currentTeamMember())) return NextResponse.json({ error: "Sign in again." }, { status: 401 });

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.storage.from(AVATAR_BUCKET).download(path);
  if (error || !data) return NextResponse.json({ error: "That picture wasn't found." }, { status: 404 });

  return new NextResponse(data.stream(), {
    headers: {
      // The type comes from our own file name, never from what was uploaded.
      "Content-Type": contentTypeOfPath(path),
      "Content-Length": String(data.size),
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}
