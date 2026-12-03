import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  Vibration,
  View,
} from 'react-native';
import * as Location from 'expo-location';
import { Ionicons } from '@expo/vector-icons';
import {
  classifyHeadingAccuracy,
  computeQiblaInfo,
  evaluateQiblaAlignment,
  getCardinalDirection,
  QIBLA_ALIGNMENT_TOLERANCE_DEGREES,
  QIBLA_HYSTERESIS_DEGREES,
  smoothCompassHeading,
  type GeoCoordinates,
  type HeadingAccuracyLevel,
} from '../domain/prayer-calendar';

export interface QiblaCompassModalProps {
  visible: boolean;
  onClose: () => void;
  isDark: boolean;
  coords: GeoCoordinates;
  locationName: string;
  isFallbackLocation: boolean;
}

const DIAL_SIZE = 260;
const TICK_COUNT = 72;

export function QiblaCompassModal({
  visible,
  onClose,
  isDark,
  coords,
  locationName,
  isFallbackLocation,
}: QiblaCompassModalProps) {
  const [headingDegrees, setHeadingDegrees] = useState<number | null>(null);
  const [isUsingTrueNorth, setIsUsingTrueNorth] = useState<boolean>(false);
  const [accuracyLevel, setAccuracyLevel] = useState<HeadingAccuracyLevel>('uncalibrated');
  const [sensorUnavailable, setSensorUnavailable] = useState<boolean>(false);

  const smoothedHeadingRef = useRef<number | null>(null);
  const hapticLatchedRef = useRef<boolean>(false);

  const qiblaInfo = useMemo(() => computeQiblaInfo(coords), [coords]);

  useEffect(() => {
    if (!visible) {
      smoothedHeadingRef.current = null;
      hapticLatchedRef.current = false;
      return;
    }

    let isMounted = true;
    let subscription: Location.LocationSubscription | null = null;

    void (async () => {
      try {
        subscription = await Location.watchHeadingAsync((heading) => {
          if (!isMounted) return;
          setSensorUnavailable(false);

          const hasTrue = typeof heading.trueHeading === 'number' && heading.trueHeading >= 0;
          const chosen = hasTrue ? heading.trueHeading : heading.magHeading;
          if (typeof chosen !== 'number' || chosen < 0) return;

          const smoothed = smoothCompassHeading(smoothedHeadingRef.current, chosen);
          smoothedHeadingRef.current = smoothed;
          setIsUsingTrueNorth(hasTrue);
          setAccuracyLevel(classifyHeadingAccuracy(heading.accuracy));
          setHeadingDegrees(smoothed);

          const evalAlign = evaluateQiblaAlignment(qiblaInfo.bearingDegrees, smoothed);
          const absRel = Math.abs(evalAlign.relativeAngleDegrees);
          if (absRel <= QIBLA_ALIGNMENT_TOLERANCE_DEGREES && !hapticLatchedRef.current) {
            hapticLatchedRef.current = true;
            Vibration.vibrate(25);
          } else if (absRel > QIBLA_HYSTERESIS_DEGREES) {
            hapticLatchedRef.current = false;
          }
        });
      } catch {
        if (isMounted) {
          setSensorUnavailable(true);
        }
      }
    })();

    return () => {
      isMounted = false;
      subscription?.remove();
    };
  }, [visible, qiblaInfo.bearingDegrees]);

  const alignment = useMemo(() => {
    if (headingDegrees === null) return null;
    return evaluateQiblaAlignment(qiblaInfo.bearingDegrees, headingDegrees);
  }, [qiblaInfo.bearingDegrees, headingDegrees]);

  const isAligned = alignment?.isAligned ?? false;
  const ringColor = isAligned ? '#10B981' : isDark ? '#38BDF8' : '#2563EB';
  const themeTextColor = isDark ? '#FFFFFF' : '#0F172A';
  const themeSecondaryColor = isDark ? '#94A3B8' : '#64748B';
  const themeCardStyle = isDark ? styles.cardDark : styles.cardLight;

  const dialRotation = alignment ? alignment.dialRotationDegrees : 0;
  const pointerRotation = alignment ? alignment.pointerRotationDegrees : qiblaInfo.bearingDegrees;
  const needsCalibration = !sensorUnavailable && (accuracyLevel === 'low' || accuracyLevel === 'uncalibrated');

  const accuracyLabel = sensorUnavailable
    ? 'Compass sensor unavailable on this device'
    : accuracyLevel === 'high'
    ? 'High Accuracy'
    : accuracyLevel === 'medium'
    ? 'Medium Accuracy'
    : accuracyLevel === 'low'
    ? 'Low Accuracy — Move in ∞'
    : 'Calibrate — Move in ∞';

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}>
      <View style={[styles.container, isDark ? styles.modalDark : styles.modalLight]}>
        {/* Header Bar */}
        <View style={styles.headerRow}>
          <View style={styles.headerLeft}>
            <View style={styles.headerIcon}>
              <Ionicons name="compass-outline" size={19} color="#2563EB" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.headerTitle, { color: themeTextColor }]}>Qibla Direction</Text>
              <Text style={[styles.headerSubtitle, { color: themeSecondaryColor }]} numberOfLines={1}>
                Makkah Al-Mukarramah · {locationName}
              </Text>
            </View>
          </View>
          <Pressable
            onPress={onClose}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="Close Qibla compass modal"
            style={({ pressed }) => [
              styles.closeButton,
              isDark ? styles.closeDark : styles.closeLight,
              pressed && { opacity: 0.7 },
            ]}>
            <Ionicons name="close" size={20} color={themeTextColor} />
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          {isFallbackLocation && (
            <View style={[styles.warningBanner, isDark ? styles.warningDark : styles.warningLight]}>
              <Ionicons name="location-outline" size={15} color="#D97706" />
              <Text style={[styles.warningText, { color: themeTextColor }]}>
                Using Manila fallback coordinates — allow Location access for exact local Qibla.
              </Text>
            </View>
          )}

          {needsCalibration && (
            <View style={[styles.warningBanner, isDark ? styles.warningDark : styles.warningLight]}>
              <Ionicons name="sync-outline" size={16} color="#F59E0B" />
              <Text style={[styles.warningText, { color: themeTextColor }]}>
                Low compass accuracy detected. Wave your phone in a slow figure-8 away from metal.
              </Text>
            </View>
          )}

          {/* Status Guidance Pill */}
          <View
            style={[
              styles.guidancePill,
              {
                backgroundColor: isAligned ? '#10B981' : isDark ? 'rgba(56, 189, 248, 0.14)' : 'rgba(37, 99, 235, 0.12)',
              },
            ]}>
            <Ionicons
              name={isAligned ? 'checkmark-circle' : sensorUnavailable ? 'navigate' : 'compass'}
              size={16}
              color={isAligned ? '#FFFFFF' : ringColor}
            />
            <Text style={[styles.guidanceText, { color: isAligned ? '#FFFFFF' : ringColor }]}>
              {alignment?.guidanceText ??
                (sensorUnavailable
                  ? `Qibla is at ${Math.round(qiblaInfo.bearingDegrees)}° ${qiblaInfo.cardinalDirection}`
                  : 'Calibrating Compass...')}
            </Text>
          </View>

          {/* Two-Layer Vector-Styled Compass (OBComapssView architecture) */}
          <View
            style={styles.compassStage}
            accessible={true}
            accessibilityLabel={`Qibla compass. Bearing ${Math.round(qiblaInfo.bearingDegrees)} degrees ${qiblaInfo.cardinalDirection}. ${alignment?.guidanceText ?? ''}`}>
            <View
              style={[
                styles.compassGlow,
                {
                  backgroundColor: isAligned ? 'rgba(16, 185, 129, 0.16)' : 'rgba(37, 99, 235, 0.06)',
                },
              ]}
            />

            {/* Fixed Top Lubber Marker */}
            <View style={styles.topLubberWrap} pointerEvents="none">
              <Ionicons name="caret-down" size={20} color={isAligned ? '#10B981' : themeTextColor} />
            </View>

            {/* Layer 1: Dial rotating with -heading */}
            <View
              style={[
                styles.dialCircle,
                themeCardStyle,
                {
                  borderColor: ringColor,
                  transform: [{ rotate: `${dialRotation}deg` }],
                },
              ]}>
              {Array.from({ length: TICK_COUNT }, (_, idx) => {
                const isMajor = idx % 6 === 0;
                return (
                  <View
                    key={idx}
                    style={[
                      styles.tickWrapper,
                      { transform: [{ rotate: `${idx * 5}deg` }] },
                    ]}>
                    <View
                      style={[
                        styles.tickMark,
                        {
                          width: isMajor ? 2 : 1,
                          height: isMajor ? 12 : 6,
                          backgroundColor:
                            idx === 0
                              ? '#EF4444'
                              : isMajor
                              ? isDark
                                ? 'rgba(255,255,255,0.65)'
                                : 'rgba(15,23,42,0.65)'
                              : isDark
                              ? 'rgba(148,163,184,0.3)'
                              : 'rgba(100,116,139,0.3)',
                        },
                      ]}
                    />
                  </View>
                );
              })}

              <Text style={[styles.cardinalN, styles.cardinalLabel]}>N</Text>
              <Text style={[styles.cardinalE, styles.cardinalLabel, { color: themeTextColor }]}>E</Text>
              <Text style={[styles.cardinalS, styles.cardinalLabel, { color: themeTextColor }]}>S</Text>
              <Text style={[styles.cardinalW, styles.cardinalLabel, { color: themeTextColor }]}>W</Text>
            </View>

            {/* Layer 2: Kaaba Pointer rotating with bearing - heading */}
            <View
              pointerEvents="none"
              style={[
                styles.pointerLayer,
                { transform: [{ rotate: `${pointerRotation}deg` }] },
              ]}>
              <View style={styles.pointerTipColumn}>
                <View
                  style={[
                    styles.kaabaIconBox,
                    { backgroundColor: isAligned ? '#10B981' : '#D97706' },
                  ]}>
                  <View style={styles.kaabaGoldBand} />
                </View>
                <View
                  style={[
                    styles.pointerShaft,
                    { backgroundColor: isAligned ? '#10B981' : '#F59E0B' },
                  ]}
                />
              </View>
              <View
                style={[
                  styles.centerPivot,
                  { backgroundColor: isAligned ? '#10B981' : ringColor },
                ]}
              />
            </View>
          </View>

          {/* 3-Column Metrics Row */}
          <View style={styles.metricsRow}>
            <View style={[styles.metricTile, themeCardStyle]}>
              <Text style={[styles.metricTitle, { color: themeSecondaryColor }]}>QIBLA</Text>
              <Text style={[styles.metricValue, { color: ringColor }]}>
                {Math.round(qiblaInfo.bearingDegrees)}° {qiblaInfo.cardinalDirection}
              </Text>
            </View>

            <View style={[styles.metricTile, themeCardStyle]}>
              <Text style={[styles.metricTitle, { color: themeSecondaryColor }]}>
                {isUsingTrueNorth ? 'TRUE HDG' : 'MAG HDG'}
              </Text>
              <Text style={[styles.metricValue, { color: themeTextColor }]}>
                {headingDegrees !== null
                  ? `${Math.round(headingDegrees)}° ${getCardinalDirection(headingDegrees)}`
                  : '—'}
              </Text>
            </View>

            <View style={[styles.metricTile, themeCardStyle]}>
              <Text style={[styles.metricTitle, { color: themeSecondaryColor }]}>DISTANCE</Text>
              <Text style={[styles.metricValue, { color: themeTextColor }]}>
                {qiblaInfo.distanceKm.toLocaleString('en-US')} km
              </Text>
            </View>
          </View>

          {/* Accuracy Footer */}
          <View style={styles.accuracyFooter}>
            <View
              style={[
                styles.accuracyDot,
                { backgroundColor: needsCalibration ? '#F59E0B' : '#10B981' },
              ]}
            />
            <Text style={[styles.accuracyText, { color: themeSecondaryColor }]}>
              {accuracyLabel}
            </Text>
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  modalLight: { backgroundColor: '#F8FAFC' },
  modalDark: { backgroundColor: '#0B0F19' },
  cardLight: { backgroundColor: '#FFFFFF', borderColor: '#E2E8F0' },
  cardDark: { backgroundColor: '#131C2E', borderColor: '#1E293B' },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: Platform.OS === 'ios' ? 20 : 18,
    paddingBottom: 14,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1, paddingRight: 10 },
  headerIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: 'rgba(37, 99, 235, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: { fontSize: 17, fontWeight: '700' },
  headerSubtitle: { fontSize: 12, marginTop: 2 },
  closeButton: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  closeLight: { backgroundColor: '#E2E8F0' },
  closeDark: { backgroundColor: '#1E293B' },
  scrollContent: { paddingHorizontal: 18, paddingBottom: 32, alignItems: 'center', gap: 16 },
  warningBanner: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1,
  },
  warningLight: { backgroundColor: '#FFFBEB', borderColor: '#FDE68A' },
  warningDark: { backgroundColor: '#1E1B18', borderColor: '#78350F' },
  warningText: { flex: 1, fontSize: 11.5, fontWeight: '500', lineHeight: 16 },
  guidancePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 999,
  },
  guidanceText: { fontSize: 14, fontWeight: '700' },
  compassStage: {
    width: 280,
    height: 280,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 4,
  },
  compassGlow: { position: 'absolute', width: 280, height: 280, borderRadius: 140 },
  topLubberWrap: { position: 'absolute', top: -2, zIndex: 10 },
  dialCircle: {
    width: DIAL_SIZE,
    height: DIAL_SIZE,
    borderRadius: DIAL_SIZE / 2,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tickWrapper: {
    position: 'absolute',
    width: DIAL_SIZE,
    height: DIAL_SIZE,
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  tickMark: { marginTop: 8, borderRadius: 1 },
  cardinalLabel: { position: 'absolute', fontSize: 15, fontWeight: '800' },
  cardinalN: { top: 28, color: '#EF4444' },
  cardinalE: { right: 28 },
  cardinalS: { bottom: 28 },
  cardinalW: { left: 28 },
  pointerLayer: {
    position: 'absolute',
    width: DIAL_SIZE,
    height: DIAL_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pointerTipColumn: {
    position: 'absolute',
    top: 22,
    alignItems: 'center',
  },
  kaabaIconBox: {
    width: 28,
    height: 28,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingTop: 6,
  },
  kaabaGoldBand: { width: 22, height: 4, backgroundColor: '#FDE047', borderRadius: 1 },
  pointerShaft: { width: 4, height: 82, marginTop: -2, borderRadius: 2 },
  centerPivot: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  metricsRow: { flexDirection: 'row', width: '100%', gap: 10 },
  metricTile: {
    flex: 1,
    borderRadius: 16,
    borderWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 6,
    alignItems: 'center',
    gap: 4,
  },
  metricTitle: { fontSize: 10, fontWeight: '700', letterSpacing: 0.5 },
  metricValue: { fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
  accuracyFooter: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  accuracyDot: { width: 8, height: 8, borderRadius: 4 },
  accuracyText: { fontSize: 12, fontWeight: '600' },
});
