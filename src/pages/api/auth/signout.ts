import type { APIRoute } from "astro";
import { authUnavailable, isExpectedSessionError } from "@/lib/auth-errors";
import { createClient } from "@/lib/supabase";

export const POST: APIRoute = async (context) => {
  const supabase = createClient(context.request.headers, context.cookies);
  if (supabase) {
    const { error } = await supabase.auth.signOut();
    if (error && !isExpectedSessionError(error)) return authUnavailable("signout", error);
  }
  return context.redirect("/");
};
