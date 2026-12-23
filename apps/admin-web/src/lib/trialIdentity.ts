/** Local preview only: look at the admin site as one staff member. The deployed site ignores this cookie. */
export function chooseTrialIdentity(userId: string): void {
  document.cookie = `yhc-preview-staff=${userId}; path=/; SameSite=Strict${userId ? '' : '; Max-Age=0'}`;
  location.hash = '#/home';
  location.reload();
}
export const tryingIdentity = () => /(?:^|; )yhc-preview-staff=[^;]/.test(document.cookie);
