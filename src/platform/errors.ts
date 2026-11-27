// رموز أخطاء الأساس (ثابتة، موثّقة في واجهة_الأساس.md). كل رد خطأ من /api فيه:
//   { code, error, message, vars? }  ← code مفتاح ترجمة ثابت، وerror/message النص العربي (للتوافق)، وvars متغيرات النص ({n} …)
// الوحدات (مثل طلبات النزلاء) تعتمد على code، مو على النص.
export const ERR_BY_STATUS: Record<number, string> = { 400: 'err.bad', 401: 'err.auth', 403: 'err.forbidden', 404: 'err.notFound', 409: 'err.conflict', 410: 'err.gone', 413: 'err.tooLarge', 429: 'err.tooMany', 500: 'err.server', 503: 'err.unavailable' };
// رموز الدخول بالرمز (POST /api/login)
export const LOGIN_CODES = { badPin: 'err.badPin', waitS: 'err.waitS', waitM: 'err.waitM', busy: 'err.busy', loginOff: 'err.loginOff', inviteGone: 'err.inviteGone' } as const;
export const errCode = (status: number, code?: string) => code || ERR_BY_STATUS[status] || 'err.server';
