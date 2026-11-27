# د21 (شرط ش1 من حكم القائد التقني): رمز غلط «مضمون» لاختبارات الدخول، مشترك بين السكربتات (أصله test_pin.py د20).
# العشوائي الصرف ممكن يطابق رمز مستخدم محلي (~900 مستخدم) فينحسب دخول ناجح ويتقلب الاختبار.
# wrong_pin(): 6 أرقام ما تطابق أي pin_hmac مسجّل. wrong_code(): 9 أرقام ما تطابق أي رمز مؤقت صالح (login_pass kind=code).
# البصمة بنفس صيغة الخادم (pinauth.ts: pinHmac / codeHmac، kid=p1). ما يطبع أي رمز ولا بصمة ولا المفتاح.
# بدون PIN_PEPPER بالبيئة ما نقدر نضمن، فيوقف (fail closed) بدل ما يرجع عشوائي.
import os, random, hmac, hashlib

def _key():
    k = os.environ.get('PIN_PEPPER', '')
    if len(k) < 32: raise SystemExit('wrongpin: PIN_PEPPER غير متوفر بالبيئة، ما نقدر نضمن رمز غلط')
    return k.encode()

def _h(dom, x): return 'p1_' + hmac.new(_key(), (dom + '\0' + x).encode(), hashlib.sha256).hexdigest()

def make(sql):
    def rows(q):
        r = sql(q)
        if r is None: return []
        if not isinstance(r, list): raise SystemExit('wrongpin: استعلام القاعدة ما رجع صفوف، ما نقدر نضمن رمز غلط')
        return r
    def wrong_pin():
        taken = {r['h'] for r in rows("SELECT data->>'pin_hmac' h FROM users WHERE data ? 'pin_hmac'")}
        for _ in range(1000):
            p = '%06d' % random.randrange(10**6)
            if _h('pin', p) not in taken: return p
        raise SystemExit('wrong_pin: no free PIN')
    def wrong_code():
        taken = {r['h'] for r in rows("SELECT h FROM login_pass WHERE kind = 'code'")}
        for _ in range(1000):
            c = '%09d' % random.randrange(10**9)
            if 'tc:' + _h('tcode', c) not in taken: return c
        raise SystemExit('wrong_code: no free code')
    return wrong_pin, wrong_code
