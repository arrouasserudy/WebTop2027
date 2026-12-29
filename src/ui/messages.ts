import type { FailureKind } from '../webtop/bridge.ts';

export const FAILURE_TEXT: Record<FailureKind, string> = {
  offline: 'אין חיבור לסמארטסקול. בדקו את האינטרנט ונסו שוב.',
  expired: 'ההתחברות פגה. צריך להתחבר מחדש.',
  blocked: 'סמארטסקול חסם את הבקשה. נסו שוב מאוחר יותר.',
  denied: 'סמארטסקול לא פותח את המידע הזה לחשבון שמחובר עכשיו.',
  unexpected: 'התקבלה תשובה לא צפויה מסמארטסקול.',
  timeout: 'סמארטסקול לא ענה בזמן. נסו שוב.',
  page: 'הדף של סמארטסקול נעצר באמצע. נסו שוב.',
};
