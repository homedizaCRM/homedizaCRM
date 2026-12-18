/** next-intl treats "." as nesting, so permission names are stored with "_" in messages/en.json. */
export function permissionMessageKey(permission: string): string {
  return permission.replaceAll(".", "_");
}
