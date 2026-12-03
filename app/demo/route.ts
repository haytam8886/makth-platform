export const dynamic='force-dynamic';
const retired=()=>Response.json({error:'روابط عرض سُرى لا تعمل على مكث',code:'retired'},{status:410,headers:{'Cache-Control':'no-store'}});
export const GET=retired;export const POST=retired;
