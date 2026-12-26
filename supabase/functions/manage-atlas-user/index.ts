import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.112.3";

// Orígenes permitidos: los fijos + los que se añadan en el secreto ALLOWED_ORIGINS (separados por comas).
const allowedOrigins = new Set([
  "null",
  "https://fisiosportmurcia.es",
  "https://www.fisiosportmurcia.es",
  "https://atlas.evenso.es",
  "https://atlasmurcia.github.io",
  ...(Deno.env.get("ALLOWED_ORIGINS") || "").split(",").map((v) => v.trim()).filter(Boolean),
]);
const allowedRoles = new Set(["administrator", "reception", "therapist", "assistant", "custom"]);

function headers(origin: string | null) {
  const value = origin && allowedOrigins.has(origin) ? origin : "https://fisiosportmurcia.es";
  return {
    "Access-Control-Allow-Origin": value,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Content-Type": "application/json; charset=utf-8",
    Vary: "Origin",
  };
}

function json(origin: string | null, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: headers(origin) });
}

function text(value: unknown, max = 254) {
  return String(value ?? "").trim().slice(0, max);
}

function temporaryPassword() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  const body = [...bytes].map((value) => alphabet[value % alphabet.length]).join("");
  return `A!${body}7z`;
}

function databasePermissions(areas: string[], role: string, management = false, readOnly = false) {
  const has = (area: string) => areas.includes(area);
  const documents = has("administrative") || has("clinical") || has("consents");
  // Recepción (decisiones de Rubén 2/11 y 5/11/2026): lee el área clínica y puede añadir documentos clínicos escaneados,
  // pero no escribir historias ni evoluciones. Se conserva aunque se edite el usuario.
  const reception = role === "reception";
  return {
    agenda_read: has("agenda"),
    agenda_write: !readOnly && has("agenda"),
    patients_read: has("patients"),
    patients_write: !readOnly && has("patients"),
    clinical_read: has("clinical") || reception,
    clinical_write: !readOnly && has("clinical"),
    clinical_documents_write: !readOnly && (has("clinical") || reception),
    consents_read: has("consents"),
    consents_write: !readOnly && has("consents"),
    documents_read: documents,
    documents_write: !readOnly && documents,
    budgets_read: has("budgets"),
    budgets_write: !readOnly && has("budgets"),
    payments_read: has("cash"),
    payments_write: !readOnly && has("cash"),
    audit_read: has("statistics"),
    manage_users: management,
    restore_deleted: management,
    configuration_write: management,
    management: management || role === "administrator",
    management_access: management,
  };
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: headers(origin) });
  if (req.method !== "POST") return json(origin, { ok: false, error: "method_not_allowed" }, 405);
  if (origin && !allowedOrigins.has(origin)) return json(origin, { ok: false, error: "origin_not_allowed" }, 403);

  try {
    const authorization = req.headers.get("authorization") || "";
    const token = authorization.replace(/^Bearer\s+/i, "");
    if (!token) return json(origin, { ok: false, error: "unauthorized" }, 401);

    const url = Deno.env.get("SUPABASE_URL")!;
    const publishable = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const callerClient = createClient(url, publishable, { global: { headers: { Authorization: authorization } } });
    const admin = createClient(url, serviceRole, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await callerClient.auth.getUser(token);
    if (authError || !authData.user) return json(origin, { ok: false, error: "unauthorized" }, 401);

    const body = await req.json();
    const action = text(body.action, 40);
    if (!["list", "save", "reset", "change-password"].includes(action)) {
      return json(origin, { ok: false, error: "invalid_action" }, 400);
    }
    const { data: callerMembership, error: membershipError } = await admin
      .from("memberships")
      .select("organization_id,clinic_id,role,permissions,active")
      .eq("user_id", authData.user.id)
      .eq("active", true)
      .limit(1)
      .single();
    if (membershipError || !callerMembership) return json(origin, { ok: false, error: "membership_required" }, 403);

    if (action === "change-password") {
      const password = text(body.password, 200);
      if (password.length < 12 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
        return json(origin, { ok: false, error: "weak_password" }, 400);
      }
      const { error: passwordError } = await admin.auth.admin.updateUserById(authData.user.id, { password });
      if (passwordError) throw passwordError;
      const permissions = { ...((body.permissions && typeof body.permissions === "object") ? body.permissions : {}) };
      const { data: current } = await admin.from("memberships").select("permissions").eq("user_id", authData.user.id).eq("active", true).limit(1).single();
      const nextPermissions = { ...(current?.permissions || permissions) };
      delete nextPermissions.must_change_password;
      const { error: updateError } = await admin.from("memberships").update({ permissions: nextPermissions }).eq("user_id", authData.user.id).eq("active", true);
      if (updateError) throw updateError;
      return json(origin, { ok: true });
    }

    const callerPermissions = (callerMembership.permissions && typeof callerMembership.permissions === "object") ? callerMembership.permissions : {};
    const canManageUsers = callerMembership.role === "owner" || callerMembership.role === "administrator" || callerPermissions.manage_users === true;
    if (!canManageUsers) return json(origin, { ok: false, error: "manage_users_required" }, 403);
    const clinicId = text(body.clinicId || callerMembership.clinic_id, 50);
    if (callerMembership.role !== "owner" && callerMembership.clinic_id && callerMembership.clinic_id !== clinicId) return json(origin, { ok: false, error: "clinic_not_allowed" }, 403);
    if (!clinicId) return json(origin, { ok: false, error: "clinic_required" }, 400);
    const { data: clinic, error: clinicError } = await admin.from("clinics").select("id,organization_id").eq("id", clinicId).eq("organization_id", callerMembership.organization_id).single();
    if (clinicError || !clinic) return json(origin, { ok: false, error: "clinic_not_allowed" }, 403);

    if (action === "list") {
      const { data, error } = await admin.from("memberships").select("user_id,role,permissions,active,profiles(full_name,email)").eq("organization_id", clinic.organization_id).eq("clinic_id", clinic.id).order("created_at");
      if (error) throw error;
      return json(origin, { ok: true, users: data || [] });
    }

    const email = text(body.email).toLowerCase();
    const fullName = text(body.fullName, 180);
    const role = text(body.role, 40);
    const areas = Array.isArray(body.areas) ? body.areas.map((item: unknown) => text(item, 40)).filter(Boolean) : [];
    const displayRole = ["Gestión", "Solo lectura"].includes(text(body.displayRole, 40)) ? text(body.displayRole, 40) : "";
    const management = body.management === true && displayRole === "Gestión";
    const readOnly = body.readOnly === true && displayRole === "Solo lectura" && !management;
    if (!email || !email.includes("@") || !fullName || !allowedRoles.has(role)) return json(origin, { ok: false, error: "invalid_user_data" }, 400);

    const pages = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
    if (pages.error) throw pages.error;
    let target = pages.data.users.find((user) => user.email?.toLowerCase() === email);
    let password: string | null = null;
    if (!target) {
      password = temporaryPassword();
      const created = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName },
        app_metadata: { atlas_user: true },
      });
      if (created.error || !created.data.user) throw created.error || new Error("user_not_created");
      target = created.data.user;
    } else {
      const updated = await admin.auth.admin.updateUserById(target.id, { user_metadata: { ...target.user_metadata, full_name: fullName } });
      if (updated.error) throw updated.error;
    }

    if (action === "reset") {
      password = temporaryPassword();
      const reset = await admin.auth.admin.updateUserById(target.id, { password });
      if (reset.error) throw reset.error;
    }

    const { data: existingMembership } = await admin.from("memberships").select("permissions").eq("organization_id", clinic.organization_id).eq("clinic_id", clinic.id).eq("user_id", target.id).maybeSingle();
    const mustChange = Boolean(password) || existingMembership?.permissions?.must_change_password === true;
    const permissions = { areas, ...databasePermissions(areas, role, management, readOnly), display_role: displayRole || null, read_only: readOnly, management, management_access: management, manage_users: management, restore_deleted: management, configuration_write: management, must_change_password: mustChange };
    const { error: upsertError } = await admin.from("memberships").upsert({
      organization_id: clinic.organization_id,
      clinic_id: clinic.id,
      user_id: target.id,
      role,
      permissions,
      active: body.active !== false,
    }, { onConflict: "organization_id,clinic_id,user_id" });
    if (upsertError) throw upsertError;
    return json(origin, { ok: true, userId: target.id, temporaryPassword: password });
  } catch (error) {
    console.error("manage-atlas-user", error);
    return json(origin, { ok: false, error: "internal_error" }, 500);
  }
});

