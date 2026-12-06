import { auth } from "@/auth";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

// No landing page. Events are per-faculty, so there is nothing to show a
// signed-out visitor: send them to sign in, everyone else to the events home.
export default async function Home() {
  let session = null;
  try {
    session = await auth();
  } catch (err) {
    console.error("Auth failed on /:", err);
  }
  redirect(session?.user ? "/dashboard" : "/login");
}
