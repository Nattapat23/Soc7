import { redirect } from "next/navigation";

// No landing page: the site opens straight on the events home. Guests can browse
// open events there; anything that needs an account (register, profile, QR, …)
// sends them to /login first.
export default function Home() {
  redirect("/dashboard");
}
