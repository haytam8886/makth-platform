import {json} from '@/src/saas/http';
export const dynamic='force-dynamic';
export async function GET(){return json({registrationAvailable:Boolean(process.env.RESEND_API_KEY&&process.env.RESEND_FROM),paymentsConfigured:Boolean(process.env.STREAM_API_KEY&&process.env.STREAM_API_SECRET),trialDays:14});}
