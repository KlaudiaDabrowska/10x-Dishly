import type { APIRoute } from "astro";

import { handleRecipeDelete, handleRecipePatch } from "@/lib/recipes/api";
import { createSupabaseRecipeWritePort, deleteOwnedRecipe } from "@/lib/recipes/supabase-write";
import { RecipeWriteError, editRecipe } from "@/lib/recipes/write";
import { createClient } from "@/lib/supabase";
import { createAdminClient } from "@/lib/supabase-admin";

export const PATCH: APIRoute = (context) =>
  handleRecipePatch(context, async (ownerId, recipeId, body) => {
    const reader = createClient(context.request.headers, context.cookies);
    const admin = createAdminClient();
    if (!reader || !admin) throw new RecipeWriteError("infrastructure-unavailable");
    return editRecipe(createSupabaseRecipeWritePort(reader, admin), ownerId, recipeId, body);
  });

export const DELETE: APIRoute = (context) =>
  handleRecipeDelete(context, async (ownerId, recipeId) => {
    const admin = createAdminClient();
    if (!admin) throw new RecipeWriteError("infrastructure-unavailable");
    await deleteOwnedRecipe(admin, ownerId, recipeId);
  });
