import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, useColorScheme, View, type StyleProp, type TextStyle } from 'react-native';

import type { FailureKind } from '../webtop/bridge.ts';
import { FAILURE_TEXT } from './messages.ts';

const light = { bg: '#f4f5f7', card: '#ffffff', text: '#16181d', soft: '#5b6270', line: '#e2e5ea', accent: '#1f5fbf', onAccent: '#ffffff', tint: '#e6eefb', warn: '#fff4dc', warnText: '#6b4700' };
const dark: typeof light = { bg: '#111317', card: '#1b1e24', text: '#eceef2', soft: '#a2a9b6', line: '#2d323b', accent: '#8ab4f8', onAccent: '#10213d', tint: '#22304a', warn: '#3a2f14', warnText: '#f5d995' };
export const useTheme = () => (useColorScheme() === 'dark' ? dark : light);

/**
 * All text goes through here. The invisible right-to-left mark at the start makes Android lay out
 * the paragraph right-to-left even when it begins with a digit or an English word.
 */
export function T(p: { children: string; size?: number; bold?: boolean; color?: string; style?: StyleProp<TextStyle>; lines?: number }) {
  const t = useTheme();
  return (
    <Text numberOfLines={p.lines} style={[{ fontSize: p.size ?? 15, color: p.color ?? t.text, fontWeight: p.bold ? '700' : '400' }, p.style]}>
      {`\u200F${p.children}`}
    </Text>
  );
}

export function Button(p: { label: string; onPress: () => void; kind?: 'main' | 'quiet'; disabled?: boolean; accessibilityLabel?: string }) {
  const t = useTheme();
  const main = p.kind !== 'quiet';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={p.accessibilityLabel}
      accessibilityState={{ disabled: !!p.disabled }}
      disabled={p.disabled}
      onPress={p.onPress}
      android_ripple={{ color: t.line }}
      style={[styles.button, { backgroundColor: main ? t.accent : t.tint, opacity: p.disabled ? 0.45 : 1 }]}
    >
      <T bold color={main ? t.onAccent : t.accent}>
        {p.label}
      </T>
    </Pressable>
  );
}

export function Chip(p: { label: string; on: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: p.on }}
      onPress={p.onPress}
      style={[styles.chip, { backgroundColor: p.on ? t.accent : t.card, borderColor: p.on ? t.accent : t.line }]}
    >
      <T bold={p.on} color={p.on ? t.onAccent : t.text}>
        {p.label}
      </T>
    </Pressable>
  );
}

export function Card(p: { children: ReactNode }) {
  const t = useTheme();
  return <View style={[styles.card, { backgroundColor: t.card, borderColor: t.line }]}>{p.children}</View>;
}

export function Title(p: { children: string }) {
  return (
    <View accessibilityRole="header">
      <T size={18} bold style={styles.title}>
        {p.children}
      </T>
    </View>
  );
}

/** Says what failed and offers the one action that can help. */
export function Problem(p: { kind: FailureKind; note?: string; onRetry: () => void; onLogin: () => void; busy?: boolean }) {
  const t = useTheme();
  const login = p.kind === 'expired';
  return (
    <View accessibilityLiveRegion="polite" style={[styles.problem, { backgroundColor: t.warn }]}>
      <T color={t.warnText}>{FAILURE_TEXT[p.kind] + (p.note ? `\n${p.note}` : '')}</T>
      {/* Trying again cannot open what the account may not see. */}
      {p.kind !== 'denied' && (
        <View style={styles.row}>
          <Button label={login ? 'התחברות' : p.busy ? 'מנסה שוב...' : 'ניסיון נוסף'} onPress={login ? p.onLogin : p.onRetry} disabled={!login && p.busy} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 48, paddingHorizontal: 18, borderRadius: 12, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  chip: { minHeight: 48, paddingHorizontal: 14, borderRadius: 24, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  card: { borderRadius: 14, borderWidth: 1, padding: 14, gap: 4 },
  title: { marginTop: 10 },
  problem: { borderRadius: 14, padding: 14, gap: 10 },
  row: { flexDirection: 'row', gap: 8 },
});
