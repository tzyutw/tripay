/* 副作用模組：一開 App 就先收走 Google 送回來的網址。只給 supabaseClient.ts 用，理由見 session.ts */
import { takeReturn } from './session';

takeReturn();
