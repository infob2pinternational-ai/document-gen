// Turns on follow-up reminder notifications for the signed-in field staff
// member: gets this phone's push token (installed app or browser), saves it
// with register_my_push_device().
import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { supabase } from './supabaseClient';
import { getFCMToken, isFirebaseConfigured } from './fcm';


export type ReminderSupport = 'native' | 'web' | 'unsupported';

export function reminderSupport(): ReminderSupport {
  if (Capacitor.isNativePlatform()) return 'native';
  if (typeof window !== 'undefined' && 'Notification' in window && 'serviceWorker' in navigator && isFirebaseConfigured()) return 'web';
  return 'unsupported';
}

/** iPhone browsers allow notifications only for an app added to the home screen. */
export function needsHomeScreenOnIphone(): boolean {
  if (typeof window === 'undefined') return false;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true;
  return ios && !standalone && !Capacitor.isNativePlatform();
}

function nativeToken(): Promise<string> {
  return new Promise((resolve, reject) => {
    (async () => {
      let status = await PushNotifications.checkPermissions();
      if (status.receive === 'prompt' || status.receive === 'prompt-with-rationale') status = await PushNotifications.requestPermissions();
      if (status.receive !== 'granted') throw new Error('Notifications are blocked for this app. Allow them in the phone settings.');
      const timer = setTimeout(() => reject(new Error('The phone did not return a notification token. Please try again.')), 15000);
      await PushNotifications.addListener('registration', token => { clearTimeout(timer); resolve(token.value); });
      await PushNotifications.addListener('registrationError', err => { clearTimeout(timer); reject(new Error(err?.error || 'Notification registration failed.')); });
      await PushNotifications.register();
    })().catch(reject);
  });
}

/** Register for scheduled reminders without sending a test push. */
export async function enableFollowUpReminders(userId: string): Promise<void> {
  if (!supabase) throw new Error('Sign in to turn on reminders.');
  const support = reminderSupport();
  if (support === 'unsupported') throw new Error('This browser cannot show notifications. Open the app in Chrome on your phone.');
  if (needsHomeScreenOnIphone()) throw new Error('On iPhone, first add this app to your home screen (Share → Add to Home Screen), then open it from there.');

  let token: string;
  let platform: 'web' | 'android' | 'ios';
  if (support === 'native') {
    token = await nativeToken();
    platform = Capacitor.getPlatform() === 'ios' ? 'ios' : 'android';
  } else {
    const result = await getFCMToken();
    if (!result.token) {
      throw new Error(result.error?.includes('denied')
        ? 'Notifications are blocked. Allow notifications for this site in the browser settings, then try again.'
        : `Could not turn on notifications: ${result.error || 'unknown error'}`);
    }
    token = result.token;
    platform = 'web';
  }

  const { data } = await supabase.auth.getSession();
  if (data.session?.user.id !== userId) throw new Error('Session changed');
  const { error } = await supabase.rpc('register_my_push_device', {
    p_token: token, p_platform: platform, p_label: navigator.userAgent.slice(0, 120)
  });
  if (error) throw new Error(`Could not save this phone for reminders: ${error.message}`);
}

let pending: Promise<void> | undefined;
let registeredUser = '';
let prompted = false;

export function autoRegisterReminders(userId: string): void {
  const support = reminderSupport();
  if (!userId || support === 'unsupported' || needsHomeScreenOnIphone() || !navigator.onLine) return;
  if (support === 'web' && Notification.permission !== 'granted') {
    registeredUser = '';
    if (Notification.permission === 'denied' || prompted) return;
    prompted = true;
  }
  if (pending || registeredUser === userId) return;
  pending = enableFollowUpReminders(userId)
    .then(() => { registeredUser = userId; })
    .catch(() => { /* Retry on focus or reconnection without blocking visits. */ })
    .finally(() => { pending = undefined; });
}
