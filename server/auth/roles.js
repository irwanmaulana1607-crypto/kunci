const ROLE_PERMISSIONS = {
  SUPER_ADMIN: new Set([
    'dashboard:read',
    'products:read',
    'products:write',
    'inventory:read',
    'inventory:write',
    'orders:read',
    'orders:write',
    'reports:read',
    'staff:manage',
    'audit:read',
    'settings:read',
  ]),
  ADMIN: new Set([
    'dashboard:read',
    'products:read',
    'products:write',
    'inventory:read',
    'inventory:write',
    'orders:read',
    'orders:write',
    'reports:read',
    'audit:read',
  ]),
  INVENTORY_STAFF: new Set([
    'dashboard:read',
    'products:read',
    'inventory:read',
    'inventory:write',
  ]),
  ORDER_STAFF: new Set([
    'dashboard:read',
    'products:read',
    'orders:read',
    'orders:write',
  ]),
  PARTNER: new Set([
    'dashboard:read',
    'products:read',
    'partner_orders:read',
    'partner_orders:write',
  ]),
}

export const ADMIN_ROLES = Object.freeze(Object.keys(ROLE_PERMISSIONS))

export function hasPermission(role, permission) {
  return ROLE_PERMISSIONS[role]?.has(permission) === true
}

export function requirePermission(permission) {
  return (request, response, next) => {
    if (!hasPermission(request.adminUser?.role, permission)) {
      return response.status(403).json({ error: 'Anda tidak memiliki izin untuk tindakan ini.' })
    }
    return next()
  }
}
