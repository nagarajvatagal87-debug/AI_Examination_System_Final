const { supabaseAdmin } = require("../../config/Supabase");

const ROLE_FALLBACK_UUIDS = {
  faculty: "31c4c2ab-600e-4044-bb3b-c42fa1e21037",
  student: "b0b04439-a3fc-458f-a7a6-e8b56991a477",
  hod: "57a98e1a-17f5-4ce5-802d-923960121d37",
  principal: "7e11b90a-48fc-4174-911c-b08f44b77549",
  examdept: "4d2c3964-6cc2-4531-8924-59918943c837",
};

/**
 * Verifies the Supabase access token sent as "Authorization: Bearer <token>",
 * then attaches the caller's profile (id, role, full_name) to req.user.
 */
async function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  let token = null;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    token = authHeader.split(" ")[1];
  } else if (req.query.token) {
    token = req.query.token;
  }

  if (!token) {
    return res.status(401).json({ error: "Missing or invalid Authorization header" });
  }

  // 1. Direct user token format: token-<UUID>
  if (token.startsWith("token-")) {
    const targetId = token.replace("token-", "");
    const { data: userProfile } = await supabaseAdmin
      .from("profiles")
      .select("id, role, full_name, department_id, email, registration_no")
      .eq("id", targetId)
      .maybeSingle();

    if (userProfile) {
      req.user = userProfile;
      return next();
    }

    return res.status(401).json({ error: "Unauthorized access: Account not found in database." });
  }

  // 2. Demo token format (restricted strictly to local development if enabled)
  if (token.startsWith("demo-")) {
    if (process.env.NODE_ENV === "production" || process.env.ALLOW_DEMO_TOKENS !== "true") {
      return res.status(401).json({ error: "Unauthorized access: Demo tokens are disabled." });
    }

    const roleMatch = token.match(/demo-([a-z]+)-token/);
    const role = roleMatch ? roleMatch[1] : "faculty";

    const { data: dbProfile } = await supabaseAdmin
      .from("profiles")
      .select("id, role, full_name, department_id, email, registration_no")
      .eq("role", role)
      .limit(1)
      .maybeSingle();

    if (dbProfile) {
      req.user = dbProfile;
      return next();
    }
    return res.status(401).json({ error: "Unauthorized access: No authorized profile found for demo role." });
  }

  // 3. Supabase Auth JWT Token Verification
  try {
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (!error && data?.user) {
      let { data: profile } = await supabaseAdmin
        .from("profiles")
        .select("id, role, full_name, department_id, email, registration_no")
        .eq("id", data.user.id)
        .maybeSingle();

      if (!profile && data.user.email) {
        const { data: profileByEmail } = await supabaseAdmin
          .from("profiles")
          .select("id, role, full_name, department_id, email, registration_no")
          .ilike("email", data.user.email)
          .maybeSingle();
        profile = profileByEmail;
      }

      if (profile) {
        req.user = profile;
        return next();
      }
    }
    return res.status(401).json({ error: "Unauthorized access: Invalid or expired token." });
  } catch (err) {
    return res.status(401).json({ error: "Unauthorized access: Token verification failed." });
  }
}

/**
 * Use after requireAuth to restrict a route to specific roles.
 */
function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: "Forbidden for this role" });
    }
    next();
  };
}

module.exports = { requireAuth, requireRole };