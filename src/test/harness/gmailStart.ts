/* 量測靶：照 `?gm=` 擺好「剛從 Google 回來」的樣子，並走跟正式版同一支 takeReturn() */
import { START } from './gmailConfig';
import { connect, openSession, takeReturn } from '@/lib/gmail/session';

if (START && !location.hash) {
  const clean = location.href;
  const back = (tail: string) => { connect(null, u => history.replaceState(null, '', `${clean}#state=${new URL(u).searchParams.get('state')}&${tail}`)); takeReturn(); };
  if (START === 'denied') back('error=access_denied');
  else if (START === 'noscope') back('access_token=x&expires_in=3599&scope=openid');
  else if (START === 'failed') back('error=server_error');
  else if (START === 'expired') openSession('demo', 0);
  else if (START !== '1') openSession('demo', 3600);
} else takeReturn();
