export type Role = 'admin' | 'doctor' | 'secretary' | 'pharmacist' | 'lab_tech';
export type FacilityType = 'clinic' | 'pharmacy' | 'lab';

/** كل ما لا يُذكر هنا ممنوع. */
const ROLE_PERMISSIONS = {
  admin: ['membership.review', 'audit.read', 'totp.reset', 'emergency.review'],
  doctor: ['record.read', 'record.write', 'prescription.write', 'lab.order', 'appointment.manage'],
  secretary: ['appointment.manage'],
  pharmacist: ['prescription.dispense'],
  lab_tech: ['lab.result'],
} as const satisfies Record<Role, readonly string[]>;

export type Permission = (typeof ROLE_PERMISSIONS)[Role][number] | 'staff.manage';

export function permissionsOf(role: Role, isOwner: boolean): Permission[] {
  return [...ROLE_PERMISSIONS[role], ...(isOwner ? (['staff.manage'] as const) : [])];
}

export const FACILITY_ROLES: Record<FacilityType, Role[]> = {
  clinic: ['doctor', 'secretary'],
  pharmacy: ['pharmacist'],
  lab: ['lab_tech'],
};

/** أدوار مهنية تحتاج إلى ترخيص تراجعه الإدارة */
export const needsLicense = (role: Role) => role !== 'secretary' && role !== 'admin';
