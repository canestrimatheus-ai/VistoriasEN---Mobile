import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import * as ImagePicker from 'expo-image-picker';
import * as Notifications from 'expo-notifications';
import * as Updates from 'expo-updates';
import { StatusBar } from 'expo-status-bar';
import { createClient } from '@supabase/supabase-js';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  BackHandler,
  Image,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Svg, { Polyline } from 'react-native-svg';

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL;
const SUPABASE_PUBLIC_KEY =
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
const WEB_API_URL = (process.env.EXPO_PUBLIC_WEB_API_URL || '').replace(/\/$/, '');
const EAS_PROJECT_ID = Constants.expoConfig?.extra?.eas?.projectId || Constants.easConfig?.projectId;
const supabase = SUPABASE_URL && SUPABASE_PUBLIC_KEY
  ? createClient(SUPABASE_URL, SUPABASE_PUBLIC_KEY, {
      auth: {
        storage: AsyncStorage,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: false,
      },
    })
  : null;

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
    priority: Notifications.AndroidNotificationPriority.HIGH,
  }),
});

const STORAGE_KEYS = {
  session: '@Vistorias/session',
  inspections: '@Vistorias/inspections',
  rejectedNotices: '@Vistorias/rejected-notices',
  decisionNotices: '@Vistorias/decision-notices',
  notificationLog: '@Vistorias/notification-log',
  profilePhoto: '@Vistorias/profile-photo',
  pendingInspections: '@Vistorias/pending-inspections',
};

const requiredPhotoItems = ['Lateral Direita', 'Lateral Esquerda', 'Traseira da Carreta', 'Cabine do Veículo'];
const applicablePhotoItems = ['Cones', 'Calços', 'Extintor', 'Placas de Simbologia'];
const allInspectionItems = [...requiredPhotoItems, ...applicablePhotoItems];
const REALTIME_REFRESH_DEBOUNCE_MS = 1500;
const APP_ACTIVE_REFRESH_COOLDOWN_MS = 60 * 1000;
const CONNECTIVITY_CHECK_MS = 2 * 60 * 1000;
const CONNECTIVITY_TIMEOUT_MS = 5000;
const MOBILE_CONFIG_CHANNEL = 'mobile-config-live';
const DRIVER_ROLE = 'driver';
const MOBILE_INSPECTION_ROLES = new Set(['app', 'inspector', 'admin', DRIVER_ROLE]);
const AUTOCHECK_TYPE = 'Vistoria Autocheck';
const DEFAULT_CHECKLIST_MODEL_VERSION = {
  id: 'autocheck-matriz-v1',
  version: 1,
  pdf: {
    title: 'D-OLHO NA SEGURANÇA - CHECKLIST',
    subtitle: 'AUTOCHECK MATRIZ',
    signature_label: 'ASSINATURA DO VISTORIADOR',
  },
  items: [
    ...requiredPhotoItems.map((label, index) => ({ id: `required-${index}`, code: `1.0${index + 1}`, label, field_type: 'photo_required', required: true, active: true })),
    ...applicablePhotoItems.map((label, index) => ({ id: `optional-${index}`, code: `1.0${index + 5}`, label, field_type: 'photo_optional', required: false, active: true })),
  ],
  app_fields: [
    { id: 'driver_name', label: 'Nome do motorista', field_type: 'driver', required: true, active: true, show_in_app: true, show_in_pdf: true, order: 1 },
    { id: 'truck_plate', label: 'Placa cavalo', field_type: 'truck_plate', required: true, active: true, show_in_app: true, show_in_pdf: true, order: 2 },
    { id: 'trailer_plate', label: 'Placa carreta', field_type: 'trailer_plate', required: true, active: true, show_in_app: true, show_in_pdf: true, order: 3 },
  ],
};

function activeModelItems(modelVersion = DEFAULT_CHECKLIST_MODEL_VERSION) {
  return (modelVersion?.items || DEFAULT_CHECKLIST_MODEL_VERSION.items)
    .filter((item) => item.active !== false)
    .sort((left, right) => (Number(left.order) || 999) - (Number(right.order) || 999));
}

function photoRequiredItems(modelVersion) {
  return evidencePhotoItems(modelVersion).filter((item) => (
    item.show_in_app !== false
    && (
      item.field_type === 'photo_required'
      || (item.required && (item.field_type === 'photo_optional' || item.requires_photo))
    )
  ));
}

function photoOptionalItems(modelVersion) {
  return activeModelItems(modelVersion).filter((item) => item.show_in_app !== false && item.field_type === 'photo_optional' && !item.required);
}

function appStepFields(modelVersion) {
  const fields = (modelVersion?.app_fields || [])
    .filter((item) => item.active !== false && item.show_in_app !== false && !['signature', 'observation'].includes(item.field_type) && !['signature', 'observations'].includes(item.id))
    .sort((left, right) => (Number(left.order) || 999) - (Number(right.order) || 999));
  return fields.length ? fields : DEFAULT_CHECKLIST_MODEL_VERSION.app_fields.filter((item) => !['signature', 'observation'].includes(item.field_type) && !['signature', 'observations'].includes(item.id));
}

function signatureConfig(modelVersion) {
  return (modelVersion?.app_fields || []).find((item) => item.field_type === 'signature')
    || { id: 'signature', label: 'Assinatura do Vistoriador', required: true, show_in_app: true, show_in_pdf: true };
}

function observationConfig(modelVersion) {
  return (modelVersion?.app_fields || []).find((item) => item.id === 'observations' || item.field_type === 'observation')
    || { id: 'observations', label: 'Campo de Observação', required: false, show_in_app: true, placeholder: 'Campo de Observação' };
}

function evidencePhotoItems(modelVersion) {
  const fields = (modelVersion?.photo_fields || [])
    .filter((item) => item.active !== false && item.show_in_app !== false)
    .sort((left, right) => (Number(left.order) || 999) - (Number(right.order) || 999));
  if (fields.length) return fields;
  return activeModelItems(modelVersion).filter((item) => (
    item.show_in_app !== false
    && (item.field_type === 'photo_required' || (item.field_type === 'photo_optional' && item.required))
  ));
}

function applicableStepItems(modelVersion) {
  const fields = (modelVersion?.applicable_items || [])
    .filter((item) => item.active !== false && item.show_in_app !== false)
    .sort((left, right) => (Number(left.order) || 999) - (Number(right.order) || 999));
  return fields.length ? fields : photoOptionalItems(modelVersion);
}

function allConfiguredItems(modelVersion) {
  return [
    ...activeModelItems(modelVersion),
    ...appStepFields(modelVersion),
    ...evidencePhotoItems(modelVersion),
    ...applicableStepItems(modelVersion),
  ].filter((item, index, list) => list.findIndex((candidate) => itemKey(candidate) === itemKey(item)) === index);
}

function itemKey(item) {
  return item.id || item.label;
}

function inspectionIconName(type, fallback = 'clipboard-outline') {
  const map = {
    'clipboard-check': 'clipboard-outline',
    'user-check': 'person-circle-outline',
    'calendar-days': 'calendar-outline',
    camera: 'camera-outline',
    'file-text': 'document-text-outline',
    'shield-check': 'shield-checkmark-outline',
    users: 'people-outline',
    settings: 'settings-outline',
  };
  return map[type?.icon] || fallback;
}

function isScheduleInspectionType(type) {
  return type?.flow === 'schedule' || type?.destination === 'schedules' || type?.id === 'schedules';
}

const emptyDraft = (modelVersion = DEFAULT_CHECKLIST_MODEL_VERSION, model = null) => ({
  type: 'Checklist',
  checklist_model_id: model?.id || 'autocheck-matriz',
  checklist_category_id: model?.category?.id || model?.category_id || '',
  checklist_category: model?.category || null,
  checklist_model_version_id: modelVersion?.id || DEFAULT_CHECKLIST_MODEL_VERSION.id,
  checklist_model_snapshot: modelVersion || DEFAULT_CHECKLIST_MODEL_VERSION,
  driver_name: '',
  inspector_name: '',
  truck_plate: '',
  trailer_plate: '',
  status: 'in_progress',
  observations: '',
  signature_paths: [],
  photos: Object.fromEntries(evidencePhotoItems(modelVersion).map((item) => [itemKey(item), []])),
  applicable: Object.fromEntries(applicableStepItems(modelVersion).map((item) => [itemKey(item), item.default_answer === 'applicable' || item.default_answer === 'Aplicável'])),
  applicable_photos: Object.fromEntries(applicableStepItems(modelVersion).map((item) => [itemKey(item), []])),
  dynamic_values: Object.fromEntries(appStepFields(modelVersion).filter((item) => !['driver', 'inspector', 'truck_plate', 'trailer_plate', 'plate', 'signature'].includes(item.field_type) && !['driver_name', 'inspector_name', 'truck_plate', 'trailer_plate', 'signature'].includes(item.id)).map((item) => [itemKey(item), ''])),
  nonconformities: Object.fromEntries(allConfiguredItems(modelVersion).map((item) => [itemKey(item), { answer: 'conforme', note: '', photos: [] }])),
});

function normalizePhotoList(value) {
  if (Array.isArray(value)) return value.filter(Boolean);
  return value ? [value] : [];
}

function photoCount(value) {
  return normalizePhotoList(value).length;
}

function getUserAccessRole(user) {
  return user?.profile?.access_role || user?.user_metadata?.access_role || user?.app_metadata?.access_role || '';
}

function canUseMobileInspections(user) {
  return MOBILE_INSPECTION_ROLES.has(getUserAccessRole(user));
}

function isDriverUser(user) {
  return getUserAccessRole(user) === DRIVER_ROLE;
}

function isAdminUser(user) {
  return getUserAccessRole(user) === 'admin';
}

function isInspectorUser(user) {
  return ['app', 'inspector'].includes(getUserAccessRole(user));
}

function normalizePlate(value = '') {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 7);
}

function formatPlate(value = '') {
  const clean = normalizePlate(value);
  if (/^[A-Z]{3}\d{4}$/.test(clean)) return `${clean.slice(0, 3)}-${clean.slice(3)}`;
  return clean;
}

function isValidPlate(value = '') {
  const clean = normalizePlate(value);
  return /^[A-Z]{3}\d{4}$/.test(clean) || /^[A-Z]{3}\d[A-Z]\d{2}$/.test(clean);
}

async function optimizePickedImage(asset) {
  if (!asset?.uri) return null;

  return {
    uri: asset.uri,
    base64: asset.base64,
    mimeType: asset.mimeType || 'image/jpeg',
  };
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState(null);
  const [screen, setScreen] = useState('login');
  const [inspections, setInspections] = useState([]);
  const [scheduleRequests, setScheduleRequests] = useState([]);
  const [driverSchedules, setDriverSchedules] = useState([]);
  const [checklistModel, setChecklistModel] = useState(null);
  const [inspectionTypes, setInspectionTypes] = useState([]);
  const [draft, setDraft] = useState(emptyDraft);
  const [fieldErrors, setFieldErrors] = useState({});
  const [step, setStep] = useState(1);
  const [savingInspection, setSavingInspection] = useState(false);
  const [finishProgress, setFinishProgress] = useState({ visible: false, percent: 0, message: '' });
  const [notifications, setNotifications] = useState([]);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profilePhoto, setProfilePhoto] = useState('');
  const [pendingInspections, setPendingInspections] = useState([]);
  const [connection, setConnection] = useState({ online: null, checking: true, lastCheckedAt: null });
  const [pushToken, setPushToken] = useState('');
  const [savingProfilePhoto, setSavingProfilePhoto] = useState(false);
  const [selectedInspection, setSelectedInspection] = useState(null);
  const [mediaPreview, setMediaPreview] = useState(null);
  const [mandatoryUpdate, setMandatoryUpdate] = useState({ visible: false, status: 'idle', message: '' });
  const [noticeModal, setNoticeModal] = useState({ visible: false, title: '', message: '', tone: 'info' });
  const [pushTokenError, setPushTokenError] = useState('');
  const backPressCountRef = useRef(0);
  const backPressTimerRef = useRef(null);
  const loadingInspectionsRef = useRef(false);
  const realtimeRefreshTimerRef = useRef(null);
  const lastActiveRefreshRef = useRef(0);
  const syncingPendingRef = useRef(false);
  const previousOnlineRef = useRef(null);

  function updateFinishProgress(percent, message) {
    setFinishProgress({ visible: true, percent: Math.max(0, Math.min(100, percent)), message });
  }

  function showNotice(title, message, tone = 'info') {
    setNoticeModal({ visible: true, title, message, tone });
  }

  function scheduleInspectionsRefresh(userId = user?.id) {
    if (!userId) return;
    if (realtimeRefreshTimerRef.current) clearTimeout(realtimeRefreshTimerRef.current);
    realtimeRefreshTimerRef.current = setTimeout(() => {
      realtimeRefreshTimerRef.current = null;
      loadInspections(userId, { silent: true });
    }, REALTIME_REFRESH_DEBOUNCE_MS);
  }

  const checkConnectivity = useCallback(async (options = {}) => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeout = controller
      ? setTimeout(() => controller.abort(), CONNECTIVITY_TIMEOUT_MS)
      : null;

    setConnection((current) => ({ ...current, checking: true }));

    try {
      const response = await fetch(`${WEB_API_URL}/api/ping?t=${Date.now()}`, {
        method: 'GET',
        cache: 'no-store',
        signal: controller?.signal,
      });
      const online = response.ok;
      const wasOnline = previousOnlineRef.current;
      previousOnlineRef.current = online;
      setConnection({ online, checking: false, lastCheckedAt: new Date().toISOString() });

      if (online && (wasOnline === false || options.syncWhenOnline)) {
        if (canUseMobileInspections(user)) {
          await retryPendingInspections({ silent: true });
          if (user?.id) await loadInspections(user.id, { silent: true });
        } else if (isDriverUser(user)) {
          await loadDriverSchedules({ silent: true });
        }
      }

      return online;
    } catch {
      previousOnlineRef.current = false;
      setConnection({ online: false, checking: false, lastCheckedAt: new Date().toISOString() });
      return false;
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }, [user?.id, user?.profile?.access_role, user?.user_metadata?.access_role]);

  useEffect(() => {
    bootstrap();
  }, []);

  useEffect(() => {
    checkConnectivity({ syncWhenOnline: false });
    const timer = setInterval(() => {
      checkConnectivity({ syncWhenOnline: false });
    }, CONNECTIVITY_CHECK_MS);
    return () => clearInterval(timer);
  }, [checkConnectivity]);

  useEffect(() => {
    const receivedSubscription = Notifications.addNotificationReceivedListener((notification) => {
      const content = notification.request.content;
      appendNotificationLog({
        id: content.data?.noticeId || content.data?.inspectionId || content.data?.scheduleId || notification.request.identifier,
        inspectionId: content.data?.inspectionId,
        scheduleId: content.data?.scheduleId,
        title: content.title || 'Notificação',
        body: content.body || '',
        created_at: new Date().toISOString(),
      });
      refreshHomeData({ silent: true });
    });
    const responseSubscription = Notifications.addNotificationResponseReceivedListener((response) => {
      const content = response.notification.request.content;
      const inspectionId = content.data?.inspectionId;
      const scheduleId = content.data?.scheduleId;
      appendNotificationLog({
        id: content.data?.noticeId || content.data?.inspectionId || scheduleId || response.notification.request.identifier,
        inspectionId,
        scheduleId,
        title: content.title || 'Notificação',
        body: content.body || '',
        created_at: new Date().toISOString(),
      });
      if (inspectionId) {
        openInspectionById(inspectionId);
      } else {
        refreshHomeData({ silent: true });
        setNotificationsOpen(true);
      }
    });

    return () => {
      receivedSubscription.remove();
      responseSubscription.remove();
    };
  }, [user?.id, inspections]);

  useEffect(() => {
    if (user?.id && pushToken) savePushToken(user.id, pushToken);
  }, [user?.id, pushToken]);

  useEffect(() => {
    if (!user?.id || pushToken) return;
    prepareNotifications({ showErrors: true });
  }, [user?.id, pushToken]);

  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (mediaPreview) {
        setMediaPreview(null);
        return true;
      }
      if (notificationsOpen) {
        setNotificationsOpen(false);
        return true;
      }
      if (profileOpen) {
        setProfileOpen(false);
        return true;
      }
      if (screen === 'inspection-detail') {
        setScreen('home');
        return true;
      }
      if (screen === 'checklist') {
        if (step > 1) {
          setStep((current) => Math.max(1, current - 1));
        } else {
          setScreen('home');
        }
        return true;
      }
      if (screen === 'home') {
        backPressCountRef.current += 1;
        if (backPressTimerRef.current) clearTimeout(backPressTimerRef.current);
        if (backPressCountRef.current >= 3) {
          BackHandler.exitApp();
          return true;
        }
        backPressTimerRef.current = setTimeout(() => {
          backPressCountRef.current = 0;
        }, 1800);
        return true;
      }
      return true;
    });

    return () => {
      subscription.remove();
      if (backPressTimerRef.current) clearTimeout(backPressTimerRef.current);
    };
  }, [mediaPreview, notificationsOpen, profileOpen, screen, step]);

  useEffect(() => {
    if (!user || !supabase) return undefined;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      const now = Date.now();
      if (now - lastActiveRefreshRef.current < APP_ACTIVE_REFRESH_COOLDOWN_MS) return;
      lastActiveRefreshRef.current = now;
      checkConnectivity({ syncWhenOnline: false });
    });
    const configChannel = supabase
      .channel(MOBILE_CONFIG_CHANNEL)
      .on('broadcast', { event: 'checklist:config' }, () => {
        refreshHomeData({ silent: true });
      })
      .subscribe();

    const inspectionChannel = canUseMobileInspections(user) ? supabase
      .channel(`mobile-inspections-live-${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'inspections', filter: `user_id=eq.${user.id}` },
        () => scheduleInspectionsRefresh(user.id)
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'inspection_photos' }, () => {
        scheduleInspectionsRefresh(user.id);
      })
      .subscribe() : null;

    return () => {
      subscription.remove();
      if (realtimeRefreshTimerRef.current) clearTimeout(realtimeRefreshTimerRef.current);
      supabase.removeChannel(configChannel);
      if (inspectionChannel) supabase.removeChannel(inspectionChannel);
    };
  }, [user?.id]);

  async function refreshHomeData(options = {}) {
    if (!user?.id) return;
    await loadChecklistModel({ silent: true });
    if (isDriverUser(user)) await loadDriverSchedules({ silent: true });
    if (canUseMobileInspections(user)) await loadInspections(user.id, { silent: true });
  }

  async function bootstrap() {
    try {
      await prepareNotifications();
      const storedPhoto = await AsyncStorage.getItem(STORAGE_KEYS.profilePhoto);
      const storedNotifications = await AsyncStorage.getItem(STORAGE_KEYS.notificationLog);
      const storedPending = await getPendingInspections();
      setPendingInspections(storedPending);
      if (storedPending.length) setInspections(storedPending.map((item) => item.localInspection));
      if (storedNotifications) setNotifications(JSON.parse(storedNotifications));
      const { data } = await supabase.auth.getSession();
      if (data.session?.user) {
        const enrichedUser = await enrichUserWithProfile(data.session.user);
        setUser(enrichedUser);
        const remotePhoto = await loadProfilePhoto(enrichedUser.id);
        setProfilePhoto(remotePhoto || storedPhoto || '');
        setScreen('home');
        if (isDriverUser(enrichedUser)) {
          await loadChecklistModel({ silent: true, categoryId: 'autocheck' });
          await loadDriverSchedules();
        }
        if (!canUseMobileInspections(enrichedUser)) {
          setInspections([]);
          setScheduleRequests([]);
          return;
        }
        await loadChecklistModel({ silent: true, categoryId: 'aggregates' });
        const loadedInspections = await loadInspections(enrichedUser.id);
        retryPendingInspections({ silent: true });
        const lastResponse = await Notifications.getLastNotificationResponseAsync();
        const inspectionId = lastResponse?.notification?.request?.content?.data?.inspectionId;
        const scheduleId = lastResponse?.notification?.request?.content?.data?.scheduleId;
        const targetInspection = (loadedInspections || []).find((inspection) => inspection.id === inspectionId);
        if (targetInspection) {
          setSelectedInspection(targetInspection);
          setScreen('inspection-detail');
        } else if (scheduleId) {
          setNotificationsOpen(true);
        }
      }
    } finally {
      setBooting(false);
    }
  }

  async function enrichUserWithProfile(authUser) {
    const token = await getAccessToken();
    if (!token) return authUser;

    try {
      const response = await fetch(`${WEB_API_URL}/api/session-profile`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.profile) return authUser;
      return {
        ...authUser,
        profile: payload.profile,
        user_metadata: {
          ...(authUser.user_metadata || {}),
          name: payload.profile.full_name || authUser.user_metadata?.name,
          access_role: payload.profile.access_role || authUser.user_metadata?.access_role,
        },
      };
    } catch {
      return authUser;
    }
  }

  async function loadInspections(userId = user?.id, options = {}) {
    if (!supabase || !userId) return [];
    if (loadingInspectionsRef.current) return inspections;
    loadingInspectionsRef.current = true;
    try {
      const token = await getAccessToken();
      if (!token) return [];

      const response = await fetch(`${WEB_API_URL}/api/mobile-inspections`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 401) {
          if (!options.silent) Alert.alert('Sessão', 'Não foi possível atualizar sua sessão agora. Tente novamente em instantes.');
          return [];
        }
        if (!options.silent) Alert.alert('Falha ao carregar', payload.error || 'Não foi possível carregar as vistorias.');
        return [];
      }
      const data = payload.inspections || [];
      setScheduleRequests(payload.schedules || []);
      const queued = await getPendingInspections();
      if (queued.length !== pendingInspections.length) setPendingInspections(queued);
      setInspections([...queued.map((item) => item.localInspection), ...(data || [])]);
      setSelectedInspection((current) => {
        if (!current?.id) return current;
        return [...queued.map((item) => item.localInspection), ...(data || [])].find((inspection) => inspection.id === current.id) || current;
      });
      await notifyInspectionDecisions(data || []);
      return data || [];
    } finally {
      loadingInspectionsRef.current = false;
    }
  }

  async function loadChecklistModel(options = {}) {
    try {
      const token = await getAccessToken();
      if (!token) return checklistModel;
      const categoryQuery = options.categoryId ? `&category_id=${encodeURIComponent(options.categoryId)}` : '';
      const response = await fetch(`${WEB_API_URL}/api/mobile-inspections?models=active${categoryQuery}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Não foi possível carregar o modelo.');
      const model = payload.model || null;
      if (payload.categories) setInspectionTypes(payload.categories || []);
      if (model) setChecklistModel(model);
      return model;
    } catch (error) {
      if (!options.silent) Alert.alert('Modelo de checklist', error.message || 'Usando modelo padrão.');
      return checklistModel;
    }
  }

  async function authedScheduleRequest(body) {
    const token = await getAccessToken();
    if (!token) throw new Error('Sessão expirada. Entre novamente.');

    const response = await fetch(`${WEB_API_URL}/api/admin-inspections`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || 'Não foi possível processar o agendamento.');
    return payload;
  }

  async function loadDriverSchedules(options = {}) {
    try {
      const payload = await authedScheduleRequest({ action: 'schedule-list' });
      setDriverSchedules(payload.schedules || []);
      return payload.schedules || [];
    } catch (error) {
      if (!options.silent) Alert.alert('Agendamentos', error.message);
      return [];
    }
  }

  async function createDriverSchedule(schedule) {
    const payload = await authedScheduleRequest({ action: 'create', ...schedule });
    await loadDriverSchedules({ silent: true });
    return payload.schedule;
  }

  async function handlePasswordReset(email) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      throw new Error('Informe um e-mail válido.');
    }
    if (!supabase) throw new Error('Serviço de login indisponível.');
    const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail);
    if (error) {
      const message = String(error.message || '').toLowerCase();
      if (message.includes('invalid')) throw new Error('E-mail inválido.');
      if (message.includes('not found') || message.includes('user')) throw new Error('E-mail não encontrado.');
      throw new Error('Não foi possível enviar as instruções agora.');
    }
    return true;
  }

  async function handleLogin(email, password) {
    if (!email.trim() || password.length < 4) {
      Alert.alert('Acesso', 'Informe e-mail e senha com pelo menos 4 caracteres.');
      return;
    }

    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password,
    });
    if (error) {
      Alert.alert('Login não realizado', error.message);
      return;
    }
    const enrichedUser = await enrichUserWithProfile(data.user);
    setUser(enrichedUser);
    const remotePhoto = await loadProfilePhoto(enrichedUser.id);
    setProfilePhoto(remotePhoto || '');
    if (remotePhoto) await AsyncStorage.setItem(STORAGE_KEYS.profilePhoto, remotePhoto);
    setScreen('home');
    if (isDriverUser(enrichedUser)) {
      await loadDriverSchedules();
    }
    if (!canUseMobileInspections(enrichedUser)) {
      setInspections([]);
      setScheduleRequests([]);
      return;
    }
    await loadInspections(enrichedUser.id);
    await retryPendingInspections();
  }

  async function handleLogout() {
    if (supabase) await supabase.auth.signOut();
    await AsyncStorage.removeItem(STORAGE_KEYS.session);
    setUser(null);
    setProfilePhoto('');
    setScreen('login');
    setProfileOpen(false);
  }

  async function getAccessToken() {
    if (!supabase) return '';
    const { data } = await supabase.auth.getSession();
    const session = data.session;
    const expiresAtMs = session?.expires_at ? session.expires_at * 1000 : 0;
    const shouldRefresh = !session?.access_token || (expiresAtMs && expiresAtMs - Date.now() < 60 * 1000);

    if (!shouldRefresh) return session.access_token;

    const { data: refreshed, error } = await supabase.auth.refreshSession();
    if (!error && refreshed.session?.access_token) return refreshed.session.access_token;
    return session?.access_token || '';
  }

  async function expireSession() {
    if (supabase) await supabase.auth.signOut().catch(() => {});
    await AsyncStorage.removeItem(STORAGE_KEYS.session);
    setUser(null);
    setProfilePhoto('');
    const queued = await getPendingInspections();
    setPendingInspections(queued);
    setInspections(queued.map((item) => item.localInspection));
    setSelectedInspection(null);
    setProfileOpen(false);
    setScreen('login');
  }

  async function loadProfilePhoto(userId) {
    if (!supabase || !userId) return '';
    const { data } = await supabase
      .from('profiles')
      .select('avatar_url')
      .eq('id', userId)
      .maybeSingle();
    return data?.avatar_url || '';
  }

  async function prepareNotifications(options = {}) {
    setPushTokenError('');
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('decisoes-vistoria', {
        name: 'Decisões de vistoria',
        importance: Notifications.AndroidImportance.HIGH,
        sound: 'default',
        vibrationPattern: [0, 250, 250, 250],
      });
      await Notifications.setNotificationChannelAsync('demandas-vistoria', {
        name: 'Novas demandas de vistoria',
        importance: Notifications.AndroidImportance.HIGH,
        sound: 'default',
        vibrationPattern: [0, 250, 250, 250],
      });
      await Notifications.setNotificationChannelAsync('alertas-vistoria-v2', {
        name: 'Alertas de vistoria',
        importance: Notifications.AndroidImportance.MAX,
        sound: 'default',
        vibrationPattern: [0, 250, 250, 250],
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      });
    }
    const permission = await Notifications.requestPermissionsAsync();
    if (!permission.granted) {
      const message = 'Permissão de notificação negada no celular.';
      setPushTokenError(message);
      if (options.showErrors) showNotice('Notificações bloqueadas', 'Ative as notificações deste app nas configurações do celular para receber alertas com o app fechado.', 'warning');
      return;
    }

    try {
      const token = await Notifications.getExpoPushTokenAsync(EAS_PROJECT_ID ? { projectId: EAS_PROJECT_ID } : undefined);
      setPushToken(token.data);
      if (user?.id) await savePushToken(user.id, token.data);
    } catch (error) {
      const message = error?.message || 'Não foi possível gerar o token de push remoto.';
      setPushTokenError(message);
      if (options.showErrors) {
        showNotice('Push não configurado', `${message}\n\nPara notificar com o app fechado, o build Android precisa estar com FCM configurado no EAS.`, 'danger');
      }
    }
  }

  async function savePushToken(userId, token) {
    if (!supabase || !userId || !token) return;
    const { data } = await supabase.auth.getSession();
    const accessToken = data.session?.access_token;
    if (!accessToken) return;

    await fetch(`${WEB_API_URL}/api/register-push-token`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        expo_push_token: token,
        push_platform: Platform.OS,
      }),
    });
  }

  async function appendNotificationLog(notice) {
    if (!notice?.id) return;
    setNotifications((current) => {
      const next = [notice, ...current.filter((item) => item.id !== notice.id)].slice(0, 30);
      AsyncStorage.setItem(STORAGE_KEYS.notificationLog, JSON.stringify(next));
      return next;
    });
  }

  async function syncOnlineUpdate() {
    if (__DEV__ || Updates.isEnabled === false) return;

    try {
      const update = await Updates.checkForUpdateAsync();
      if (!update.isAvailable) return;

      setMandatoryUpdate({
        visible: true,
        status: 'downloading',
        message: 'Nova atualização disponível. Baixando a versão mais recente em segundo plano.',
      });
      await Updates.fetchUpdateAsync();
      setMandatoryUpdate({
        visible: true,
        status: 'ready',
        message: 'A atualização foi baixada. Reinicie para aplicar sem perder sua sessão.',
      });
    } catch {
      // Atualizações online não devem impedir o uso do app.
      setMandatoryUpdate({ visible: false, status: 'idle', message: '' });
    }
  }

  async function applyMandatoryUpdate() {
    setMandatoryUpdate((current) => ({
      ...current,
      status: 'restarting',
      message: 'Reiniciando o app...',
    }));
    await Updates.reloadAsync();
  }

  async function notifyInspectionDecisions(items) {
    const decided = items.filter((item) => ['approved', 'rejected'].includes(item.status));
    if (!decided.length) return;

    const stored = await AsyncStorage.getItem(STORAGE_KEYS.decisionNotices);
    const notified = new Set(stored ? JSON.parse(stored) : []);
    const nextNotified = new Set(notified);
    const storedLog = await AsyncStorage.getItem(STORAGE_KEYS.notificationLog);
    const nextLog = storedLog ? JSON.parse(storedLog) : [];
    const newNotices = [];

    for (const inspection of decided) {
      const noticeKey = `${inspection.id}:${inspection.status}`;
      if (notified.has(noticeKey)) continue;
      const reason = cleanRejectionReason(inspection.observations);
      const inspectionLabel = describeInspection(inspection);
      const notice = inspection.status === 'rejected'
        ? {
            id: noticeKey,
            title: 'Vistoria reprovada',
            body: `${inspectionLabel}. Reprovado por: ${reason || 'Motivo não informado.'}`,
            created_at: new Date().toISOString(),
          }
        : {
            id: noticeKey,
            title: 'Vistoria aprovada',
            body: `${inspectionLabel} foi aprovada.`,
            created_at: new Date().toISOString(),
          };
      nextNotified.add(noticeKey);
      newNotices.push(notice);
    }

    if (newNotices.length) {
      const updatedLog = [...newNotices, ...nextLog].slice(0, 30);
      setNotifications(updatedLog);
      setNotificationsOpen(true);
      await AsyncStorage.setItem(STORAGE_KEYS.notificationLog, JSON.stringify(updatedLog));
      await AsyncStorage.setItem(STORAGE_KEYS.decisionNotices, JSON.stringify([...nextNotified]));
    }
  }

  function cleanRejectionReason(value) {
    return String(value || '')
      .replace(/^Motivo da reprovação:\s*/i, '')
      .trim();
  }

  function describeInspection(inspection) {
    const driver = inspection.driver_name || 'Motorista não informado';
    const plates = [inspection.truck_plate, inspection.trailer_plate].filter(Boolean).join(' / ');
    return plates ? `${driver} - ${plates}` : driver;
  }

  function updateNonconformity(item, patch) {
    setDraft((current) => ({
      ...current,
      nonconformities: {
        ...current.nonconformities,
        [item]: {
          ...(current.nonconformities[item] || { answer: 'conforme', note: '', photos: [] }),
          ...patch,
        },
      },
    }));
  }

  async function startInspection(schedule = null, categoryOverride = null) {
    const driverOwnAutocheck = !schedule?.id && isDriverUser(user);
    const modelCategoryId = categoryOverride?.id || (driverOwnAutocheck ? 'autocheck' : (schedule?.id ? 'schedules' : 'aggregates'));
    const latestModel = await loadChecklistModel({ silent: true, categoryId: modelCategoryId });
    const modelVersion = latestModel?.current_version || checklistModel?.current_version || DEFAULT_CHECKLIST_MODEL_VERSION;
    const inspectionType = latestModel?.category?.name || categoryOverride?.name || (driverOwnAutocheck ? AUTOCHECK_TYPE : (schedule?.id ? 'Agendada' : 'Checklist'));
    setDraft({
      ...emptyDraft(modelVersion, latestModel || checklistModel),
      schedule_id: schedule?.id || '',
      type: inspectionType,
      driver_name: driverOwnAutocheck ? getUserName(user) : (schedule?.driver_name || ''),
      inspector_name: isInspectorUser(user) ? getUserName(user) : '',
      truck_plate: formatPlate(schedule?.truck_plate || ''),
      trailer_plate: formatPlate(schedule?.trailer_plate || ''),
    });
    setFieldErrors({});
    setStep(1);
    setSelectedInspection(null);
    setScreen('checklist');
  }

  function openInspection(inspection) {
    setSelectedInspection(inspection);
    setNotificationsOpen(false);
    setScreen('inspection-detail');
  }

  async function openInspectionById(inspectionId) {
    if (!inspectionId) return;
    const localInspection = inspections.find((inspection) => inspection.id === inspectionId);
    if (localInspection) {
      openInspection(localInspection);
      return;
    }
    const freshInspections = await loadInspections(user?.id, { silent: true });
    const freshInspection = (freshInspections || []).find((inspection) => inspection.id === inspectionId);
    if (freshInspection) openInspection(freshInspection);
  }

  async function getPendingInspections() {
    const stored = await AsyncStorage.getItem(STORAGE_KEYS.pendingInspections);
    if (!stored) return [];
    try {
      const parsed = JSON.parse(stored);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  async function savePendingInspections(queue) {
    const nextQueue = Array.isArray(queue) ? queue : [];
    setPendingInspections(nextQueue);
    await AsyncStorage.setItem(STORAGE_KEYS.pendingInspections, JSON.stringify(nextQueue));
    setInspections((current) => {
      const remote = current.filter((inspection) => !inspection.offline_pending);
      return [...nextQueue.map((item) => item.localInspection), ...remote];
    });
  }

  async function enqueuePendingInspection(finished, requestBody, reason = '') {
    const id = `pending-${Date.now()}`;
    const localPhotos = (requestBody.photos || []).map((photo, index) => ({
      id: `${id}-photo-${index}`,
      label: photo.label,
      local_uri: photo.local_uri || photo.data_url || '',
    }));
    const localInspection = {
      ...finished,
      id,
      status: 'pending_upload',
      offline_pending: true,
      offline_reason: reason,
      signature_data: requestBody.signature_data || finished.signature_data || finished.signature_paths || [],
      inspection_photos: localPhotos,
    };
    const queue = await getPendingInspections();
    await savePendingInspections([{ id, localInspection, requestBody, created_at: new Date().toISOString() }, ...queue]);
    return localInspection;
  }

  async function submitInspectionRequest(token, requestBody) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeout = controller ? setTimeout(() => controller.abort(), 45000) : null;
    try {
      const response = await fetch(`${WEB_API_URL}/api/submit-inspection`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(requestBody),
        signal: controller?.signal,
      });
      const payload = await response.json().catch(() => ({}));
      return { response, payload };
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  async function retryPendingInspections(options = {}) {
    if (syncingPendingRef.current || !supabase) return;
    syncingPendingRef.current = true;
    try {
      const queue = await getPendingInspections();
      if (!queue.length) return;

      const token = await getAccessToken();
      if (!token) return;

      const remaining = [];
      let sent = 0;

      for (const item of queue) {
        try {
          const { response } = await submitInspectionRequest(token, item.requestBody);
          if (response.ok) {
            sent += 1;
          } else if (response.status === 401 || response.status === 403 || response.status >= 500) {
            remaining.push(item);
            if (response.status === 401 || response.status === 403) break;
          } else {
            remaining.push(item);
          }
        } catch {
          remaining.push(item);
        }
      }

      await savePendingInspections(remaining);
      if (sent) {
        await loadInspections(user?.id, { silent: true });
        if (!options.silent) Alert.alert('Vistorias enviadas', `${sent} vistoria(s) pendente(s) foram enviadas.`);
      }
    } finally {
      syncingPendingRef.current = false;
    }
  }

  function prependInspection(inspection) {
    if (!inspection?.id) return;
    const normalized = {
      ...inspection,
      inspection_photos: inspection.inspection_photos || [],
    };
    setInspections((current) => [normalized, ...current.filter((item) => item.id !== normalized.id)]);
  }

  function draftValueForAppField(field) {
    const id = String(field.id || '');
    const type = String(field.field_type || '');
    if (id === 'driver_name' || type === 'driver') return draft.driver_name;
    if (id === 'inspector_name' || type === 'inspector') return draft.inspector_name;
    if (id === 'truck_plate' || type === 'truck_plate') return draft.truck_plate;
    if (id === 'trailer_plate' || type === 'trailer_plate') return draft.trailer_plate;
    if (id === 'observations' || type === 'observation') return draft.observations;
    if (type === 'date') return draft.dynamic_values?.[itemKey(field)] || new Date().toLocaleDateString('pt-BR');
    if (type === 'time') return draft.dynamic_values?.[itemKey(field)] || new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    return draft.dynamic_values?.[itemKey(field)] || '';
  }

  function validateInitialData() {
    const errors = {};
    appStepFields(draft.checklist_model_snapshot).forEach((field) => {
      const key = itemKey(field);
      const value = String(draftValueForAppField(field) || '').trim();
      if (field.required && !value) errors[key] = '*este campo é obrigatório';
      if (value && ['truck_plate', 'trailer_plate', 'plate'].includes(field.field_type) && !isValidPlate(value)) {
        errors[key] = 'Placa inválida. Verifique e tente novamente.';
      }
      if (value && ['truck_plate', 'trailer_plate'].includes(key) && !isValidPlate(value)) {
        errors[key] = 'Placa inválida. Verifique e tente novamente.';
      }
    });

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

function validateRequiredPhotos() {
    const requiredItems = evidencePhotoItems(draft.checklist_model_snapshot);
    const missingPhoto = requiredItems.find((item) => {
      const minimum = Math.max(item.required ? 1 : 0, Number(item.min_photos) || 0);
      return minimum > 0 && photoCount(draft.photos[itemKey(item)]) < minimum;
    });
    if (missingPhoto) {
      showNotice('Foto obrigatória pendente', `Registre ${Math.max(missingPhoto.required ? 1 : 0, Number(missingPhoto.min_photos) || 0)} foto(s) em: ${missingPhoto.label}.`, 'warning');
      return false;
    }

    const invalidNonconformity = requiredItems.find((item) => {
      const info = draft.nonconformities[itemKey(item)];
      return item.require_nonconformity_note !== false && info?.answer === 'nao_conforme' && !(info.note || '').trim();
    });
    if (invalidNonconformity) {
      showNotice('Não conformidade', `Descreva a não conformidade de ${invalidNonconformity.label}.`, 'warning');
      return false;
    }

    return true;
  }

function validateFinalData() {
    const optionalItems = applicableStepItems(draft.checklist_model_snapshot);
    const missingDynamic = appStepFields(draft.checklist_model_snapshot).find((item) => (
      !['signature', 'observation'].includes(item.field_type)
      && item.required
      && !String(draftValueForAppField(item) || '').trim()
    ));
    if (missingDynamic) {
      showNotice('Campo obrigatório', `Preencha: ${missingDynamic.label}.`, 'warning');
      return false;
    }

    const observation = observationConfig(draft.checklist_model_snapshot);
    if (observation.active !== false && observation.show_in_app !== false && observation.required && !String(draft.observations || '').trim()) {
      showNotice('Campo obrigatório', `Preencha: ${observation.label || 'Campo de Observação'}.`, 'warning');
      return false;
    }

    const missingApplicablePhoto = optionalItems.find((item) => draft.applicable[itemKey(item)] && item.requires_photo && photoCount(draft.applicable_photos[itemKey(item)]) < Math.max(1, Number(item.min_photos) || 1));
    if (missingApplicablePhoto) {
      showNotice('Foto condicional obrigatória', `Registre a foto de ${missingApplicablePhoto.label} ou marque como N/A.`, 'warning');
      return false;
    }

    const signature = signatureConfig(draft.checklist_model_snapshot);
    if (signature.active !== false && signature.show_in_app !== false && signature.required !== false && !draft.signature_paths.length) {
      showNotice('Assinatura obrigatória', 'Assine no campo de assinatura do vistoriador.', 'warning');
      return false;
    }

    const invalidNonconformity = optionalItems.find((item) => {
      const key = itemKey(item);
      const info = draft.nonconformities[key];
      return draft.applicable[key] && info?.answer === 'nao_conforme' && !(info.note || '').trim();
    });
    if (invalidNonconformity) {
      showNotice('Não conformidade', `Descreva a não conformidade de ${invalidNonconformity.label}.`, 'warning');
      return false;
    }

    return true;
  }

  function validateStep(targetStep = step) {
    if (targetStep === 1) return validateInitialData();
    if (targetStep === 2) return validateRequiredPhotos();
    if (targetStep === 3) return validateFinalData();
    return true;
  }

  async function finishInspection() {
    if (savingInspection) return;

    if (!validateInitialData()) {
      setStep(1);
      return;
    }

    if (!validateRequiredPhotos()) {
      setStep(2);
      return;
    }

    if (!validateFinalData()) {
      setStep(3);
      return;
    }

    setSavingInspection(true);

    const nonconformityMeta = Object.fromEntries(Object.entries(draft.nonconformities).map(([label, info]) => [
      label,
      {
        answer: info.answer,
        note: info.note,
        hasPhoto: Boolean(photoCount(info.photos || info.photo)),
      },
    ]));
    const appFieldValues = Object.fromEntries(appStepFields(draft.checklist_model_snapshot).map((field) => [
      itemKey(field),
      draftValueForAppField(field),
    ]));

    const finished = {
      ...draft,
      status: 'completed',
      created_at: new Date().toISOString(),
      completed_at: new Date().toISOString(),
      user_id: user?.id,
      applicable: {
        ...draft.applicable,
        __nonconformities: nonconformityMeta,
        __checklist_model: {
          model_id: draft.checklist_model_id,
          version_id: draft.checklist_model_version_id,
          category_id: draft.checklist_category_id,
          category: draft.checklist_category || checklistModel?.category || null,
          snapshot: draft.checklist_model_snapshot,
        },
        __dynamic_values: { ...(draft.dynamic_values || {}), ...appFieldValues },
      },
    };

    try {
      if (supabase) {
        updateFinishProgress(8, 'Preparando vistoria...');
        const { photos, applicable_photos, signature_paths, nonconformities, ...inspection } = finished;
        const token = await getAccessToken();

        const labelByKey = new Map(allConfiguredItems(draft.checklist_model_snapshot).map((item) => [
          itemKey(item),
          item.code ? `${item.code} - ${item.label}` : item.label,
        ]));
        const regularPhotoEntries = [...Object.entries(photos), ...Object.entries(applicable_photos)]
          .flatMap(([key, value]) => normalizePhotoList(value).map((photo) => [labelByKey.get(key) || key, photo]));
        const regularPhotos = [];
        for (let index = 0; index < regularPhotoEntries.length; index += 1) {
          const [label, photo] = regularPhotoEntries[index];
          const percent = regularPhotoEntries.length
            ? 12 + Math.round(((index + 1) / regularPhotoEntries.length) * 48)
            : 60;
          updateFinishProgress(percent, `Preparando foto ${index + 1} de ${regularPhotoEntries.length}...`);
          regularPhotos.push({
            label,
            ...(await photoToPayload(photo)),
          });
        }
        const photoRows = regularPhotos;
        const requestBody = {
          inspection,
          signature_data: signature_paths,
          photos: photoRows,
        };

        if (connection.online === false) {
          updateFinishProgress(92, 'Salvando para enviar depois...');
          await enqueuePendingInspection(finished, requestBody, 'Sem internet');
          showNotice('Salvo offline', 'A vistoria será enviada automaticamente quando a internet voltar.', 'info');
          setDraft(emptyDraft(draft.checklist_model_snapshot, checklistModel));
          setFieldErrors({});
          setScreen('home');
          return;
        }

        if (!token) {
          updateFinishProgress(92, 'Salvando para enviar depois...');
          await enqueuePendingInspection(finished, requestBody, 'Sessão ausente');
          showNotice('Salvo offline', 'A vistoria será enviada automaticamente quando a sessão for recuperada.', 'info');
          setDraft(emptyDraft(draft.checklist_model_snapshot, checklistModel));
          setFieldErrors({});
          setScreen('home');
          return;
        }

        let response;
        let payload;
        try {
          updateFinishProgress(72, 'Enviando para o servidor...');
          const result = await submitInspectionRequest(token, requestBody);
          response = result.response;
          payload = result.payload;
        } catch {
          updateFinishProgress(92, 'Salvando para enviar depois...');
          await enqueuePendingInspection(finished, requestBody, 'Sem conexão');
          showNotice('Salvo offline', 'A vistoria será enviada automaticamente quando a conexão voltar.', 'info');
          setDraft(emptyDraft(draft.checklist_model_snapshot, checklistModel));
          setFieldErrors({});
          setScreen('home');
          return;
        }

        if (!response.ok) {
          if (response.status === 401 || response.status === 403 || response.status >= 500) {
            updateFinishProgress(92, 'Salvando para enviar depois...');
            await enqueuePendingInspection(finished, requestBody, payload.error || 'Envio pendente');
            showNotice('Salvo offline', 'A vistoria será enviada automaticamente assim que o servidor responder.', 'info');
            setDraft(emptyDraft(draft.checklist_model_snapshot, checklistModel));
            setFieldErrors({});
            setScreen('home');
            return;
          }
          showNotice('Erro ao salvar', formatRemoteError(payload), 'danger');
          return;
        }

        if (payload.inspection) {
          prependInspection(payload.inspection);
        }

        if (payload.photos_error) {
          showNotice('Vistoria salva', `A vistoria foi salva, mas houve erro ao vincular as fotos: ${formatRemoteError(payload.photos_error)}`, 'warning');
        }
        updateFinishProgress(94, 'Atualizando lista...');
        await loadInspections(user.id, { silent: true });
        if (isDriverUser(user)) await loadDriverSchedules({ silent: true });
      } else {
        const localFinished = { ...finished, id: `inspection-${Date.now()}` };
        const next = [localFinished, ...inspections];
        setInspections(next);
        await AsyncStorage.setItem(STORAGE_KEYS.inspections, JSON.stringify(next));
      }

      setDraft(emptyDraft(draft.checklist_model_snapshot, checklistModel));
      setFieldErrors({});
      updateFinishProgress(100, 'Finalizado.');
      setScreen('home');
      showNotice('Vistoria concluída', 'Vistoria enviada com sucesso.', 'success');
    } finally {
      setSavingInspection(false);
      setTimeout(() => setFinishProgress({ visible: false, percent: 0, message: '' }), 450);
    }
  }

  function formatRemoteError(error) {
    if (Array.isArray(error?.photos_error)) {
      return [
        error.error,
        ...error.photos_error.map((item) => `${item.label || 'Foto'}: ${item.error || 'falha no upload'}`),
      ].filter(Boolean).join('\n');
    }
    if (Array.isArray(error)) {
      return error.map((item) => `${item.label || 'Foto'}: ${item.error || 'falha no upload'}`).join('\n');
    }
    return [error?.error, error?.code, error?.details, error?.hint].filter(Boolean).join('\n') || 'Não foi possível salvar a vistoria.';
  }

  async function photoToPayload(photo) {
    if (typeof photo === 'string') {
      return {
        local_uri: photo,
        data_url: await uriToDataUrl(photo),
      };
    }

    return {
      local_uri: photo?.uri || '',
      data_url: photo?.base64 ? `data:${photo.mimeType || 'image/jpeg'};base64,${photo.base64}` : await uriToDataUrl(photo?.uri),
    };
  }

  async function uriToDataUrl(uri) {
    if (!uri || String(uri).startsWith('file:')) return '';
    if (String(uri).startsWith('data:image/')) return uri;
    if (!String(uri).startsWith('blob:') && !String(uri).startsWith('http')) return '';
    if (typeof FileReader === 'undefined' || typeof fetch === 'undefined') return '';

    try {
      const response = await fetch(uri);
      const blob = await response.blob();
      return await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(String(reader.result || ''));
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
    } catch {
      return '';
    }
  }

  async function changeProfilePhoto() {
    const source = await new Promise((resolve) => {
      Alert.alert('Foto do perfil', 'Escolha a origem da foto.', [
        { text: 'Câmera', onPress: () => resolve('camera') },
        { text: 'Galeria', onPress: () => resolve('gallery') },
        { text: 'Cancelar', style: 'cancel', onPress: () => resolve('cancel') },
      ]);
    });
    if (source === 'cancel') return;

    const permission = source === 'camera'
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('Foto do perfil', 'Permita o acesso para atualizar a foto do perfil.');
      return;
    }

    const pickerOptions = {
      quality: 0.2,
      allowsEditing: true,
      aspect: [1, 1],
      base64: true,
    };
    const result = source === 'camera'
      ? await ImagePicker.launchCameraAsync(pickerOptions)
      : await ImagePicker.launchImageLibraryAsync({
        ...pickerOptions,
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
      });
    if (result.canceled) return;

    const asset = await optimizePickedImage(result.assets[0] || {}) || {};
    const uri = asset.uri || '';
    const dataUrl = asset.base64 ? `data:${asset.mimeType || 'image/jpeg'};base64,${asset.base64}` : await uriToDataUrl(uri);
    setProfilePhoto(uri);
    await AsyncStorage.setItem(STORAGE_KEYS.profilePhoto, uri);

    if (!supabase || !dataUrl) return;
    setSavingProfilePhoto(true);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('Sessão expirada. Entre novamente.');

      const response = await fetch(`${WEB_API_URL}/api/update-profile-photo`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ data_url: dataUrl }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Não foi possível salvar a foto.');
      setProfilePhoto(payload.avatar_url);
      await AsyncStorage.setItem(STORAGE_KEYS.profilePhoto, payload.avatar_url);
    } catch (photoError) {
      Alert.alert('Foto do perfil', photoError.message);
    } finally {
      setSavingProfilePhoto(false);
    }
  }

  async function clearNotifications() {
    setNotifications([]);
    await AsyncStorage.removeItem(STORAGE_KEYS.notificationLog);
  }

  if (booting) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color="#0b74de" />
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      <View style={[styles.shell, screen === 'login' && styles.loginShell]}>
      <StatusBar style="light" />
      {screen === 'login' && <LoginScreen onLogin={handleLogin} onForgotPassword={handlePasswordReset} />}
      {screen === 'home' && isDriverUser(user) && (
        <DriverHomeScreen
          user={user}
          profilePhoto={profilePhoto}
          schedules={driverSchedules}
          inspections={inspections}
          inspectionTypes={inspectionTypes}
          onStartInspection={() => startInspection()}
          onStartTypedInspection={(type) => startInspection(null, type)}
          onOpenScheduleForm={() => setScreen('driver-schedule-form')}
          onOpenInspection={openInspection}
          notifications={notifications}
          onOpenNotifications={() => setNotificationsOpen(true)}
          onRefresh={() => {
            loadDriverSchedules();
            loadInspections(user?.id, { silent: true });
          }}
          onOpenProfile={() => setProfileOpen(true)}
        />
      )}
      {screen === 'driver-schedule-form' && isDriverUser(user) && (
        <DriverScheduleFormScreen
          user={user}
          profilePhoto={profilePhoto}
          onCreateSchedule={createDriverSchedule}
          onBack={() => setScreen('home')}
          onNotice={showNotice}
        />
      )}
      {screen === 'home' && isInspectorUser(user) && (
        <InspectorHomeScreen
          user={user}
          inspections={inspections}
          scheduleRequests={scheduleRequests}
          inspectionTypes={inspectionTypes}
          onNewInspection={startInspection}
          onStartTypedInspection={(type) => startInspection(null, type)}
          onStartScheduledInspection={startInspection}
          onOpenInspection={openInspection}
          notifications={notifications}
          onOpenNotifications={() => setNotificationsOpen(true)}
          onOpenProfile={() => setProfileOpen(true)}
          profilePhoto={profilePhoto}
        />
      )}
      {screen === 'home' && isAdminUser(user) && (
        <AdminAppHomeScreen
          user={user}
          profilePhoto={profilePhoto}
          notifications={notifications}
          onOpenNotifications={() => setNotificationsOpen(true)}
          onOpenProfile={() => setProfileOpen(true)}
        />
      )}
      {screen === 'inspection-detail' && selectedInspection && (
        <CleanInspectionDetailScreen
          inspection={selectedInspection}
          onBack={() => setScreen('home')}
          onOpenMedia={setMediaPreview}
        />
      )}
      {screen === 'checklist' && (
        <ChecklistScreen
          step={step}
          setStep={setStep}
          draft={draft}
          setDraft={setDraft}
          onBack={() => setScreen('home')}
          onFinish={finishInspection}
          validateStep={validateStep}
          saving={savingInspection}
          updateNonconformity={updateNonconformity}
          fieldErrors={fieldErrors}
          setFieldErrors={setFieldErrors}
          lockDriverName={isDriverUser(user) && draft.type === AUTOCHECK_TYPE && !draft.schedule_id}
          lockInspectorName={isInspectorUser(user)}
        />
      )}
      <NotificationsModal
        visible={notificationsOpen}
        notifications={notifications}
        onClose={() => setNotificationsOpen(false)}
        onClear={clearNotifications}
        onRefresh={() => refreshHomeData({ silent: true })}
        onOpenInspection={openInspectionById}
      />
      <MediaPreviewModal
        uri={mediaPreview}
        onClose={() => setMediaPreview(null)}
      />
      <ProfileModal
        visible={profileOpen}
        user={user}
        profilePhoto={profilePhoto}
        savingPhoto={savingProfilePhoto}
        onChangePhoto={changeProfilePhoto}
        onLogout={handleLogout}
        onClose={() => setProfileOpen(false)}
      />
      <MandatoryUpdateModal
        visible={mandatoryUpdate.visible}
        status={mandatoryUpdate.status}
        message={mandatoryUpdate.message}
        onRestart={applyMandatoryUpdate}
      />
      <FinishProgressModal
        visible={finishProgress.visible}
        percent={finishProgress.percent}
        message={finishProgress.message}
      />
      <NoticeModal
        visible={noticeModal.visible}
        title={noticeModal.title}
        message={noticeModal.message}
        tone={noticeModal.tone}
        onClose={() => setNoticeModal((current) => ({ ...current, visible: false }))}
      />
      </View>
    </SafeAreaProvider>
  );
}

function LoginScreen({ onLogin, onForgotPassword }) {
  const insets = useSafeAreaInsets();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [stage, setStage] = useState('email');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');

  function continueToPassword() {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setMessage('Informe um e-mail válido.');
      return;
    }
    setEmail(cleanEmail);
    setMessage('');
    setStage('password');
  }

  async function submitLogin() {
    setLoading(true);
    setMessage('');
    try {
      await onLogin(email, password);
    } finally {
      setLoading(false);
    }
  }

  async function resetPassword() {
    setLoading(true);
    setMessage('');
    try {
      await onForgotPassword(email);
      setMessage('Enviamos as instruções para redefinir sua senha no email informado.');
    } catch (error) {
      setMessage(error.message || 'Não foi possível enviar as instruções.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.login}>
      <ScrollView
        style={styles.loginScrollView}
        contentContainerStyle={[styles.loginScroll, { paddingTop: 30 + insets.top, paddingBottom: 30 + insets.bottom }]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.loginCenter}>
          <View style={styles.brandIcon}>
            <Ionicons name="clipboard-outline" size={50} color="#fff" />
            <View style={styles.brandCheck}>
              <Ionicons name="checkmark" size={24} color="#fff" />
            </View>
          </View>
          <Text style={styles.brandTitle}>Vistorias</Text>
          <Text style={styles.brandSubtitle}>APP INTERNO</Text>
          <Text style={styles.loginCopy}>{stage === 'email' ? 'Entre com seu e-mail para continuar.' : 'Agora informe sua senha.'}</Text>
          <View style={styles.loginCard}>
            {stage === 'email' ? (
              <>
                <TextInput
                  value={email}
                  onChangeText={(value) => {
                    setEmail(value);
                    setMessage('');
                  }}
                  autoCapitalize="none"
                  keyboardType="email-address"
                  autoComplete="email"
                  textContentType="emailAddress"
                  placeholder="E-mail"
                  placeholderTextColor="#9aa7bb"
                  style={styles.input}
                />
                <Pressable style={[styles.primaryButton, styles.fullWidthButton]} onPress={continueToPassword}>
                  <Text style={styles.primaryText}>Continuar</Text>
                </Pressable>
              </>
            ) : (
              <>
                <View style={styles.emailReview}>
                  <Text style={styles.emailReviewLabel}>E-mail</Text>
                  <Text style={styles.emailReviewValue}>{email}</Text>
                </View>
                <TextInput
                  value={password}
                  onChangeText={setPassword}
                  placeholder="Senha"
                  placeholderTextColor="#9aa7bb"
                  secureTextEntry
                  autoComplete="password"
                  textContentType="password"
                  style={styles.input}
                />
                <Pressable style={[styles.primaryButton, styles.fullWidthButton, loading && styles.disabledButton]} onPress={submitLogin} disabled={loading}>
                  {loading && <ActivityIndicator color="#fff" />}
                  <Text style={styles.primaryText}>{loading ? 'Entrando...' : 'Entrar'}</Text>
                </Pressable>
                <Pressable style={styles.loginTextButton} onPress={resetPassword} disabled={loading}>
                  <Text style={styles.loginTextButtonText}>Esqueci minha senha</Text>
                </Pressable>
              </>
            )}
            {!!message && <Text style={styles.loginMessage}>{message}</Text>}
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function HomeScreen({ user, inspections, onNewInspection, onRefresh, notifications, onOpenNotifications, onOpenProfile, profilePhoto }) {
  const insets = useSafeAreaInsets();
  const totals = useMemo(() => ({
    awaiting: inspections.filter((item) => !['approved', 'rejected'].includes(item.status)).length,
    approved: inspections.filter((item) => item.status === 'approved').length,
  }), [inspections]);

  return (
    <View style={styles.screen}>
      <Header
        title={`Olá, ${getUserName(user)}!`}
        onOpenNotifications={onOpenNotifications}
        onOpenProfile={onOpenProfile}
        notificationCount={notifications.length}
        profilePhoto={profilePhoto}
      />
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: 18 + insets.bottom }]}>
        <View style={styles.summaryRow}>
          <SummaryCard label="Aguardando aprovação" value={totals.awaiting} tone="#f6a800" />
          <SummaryCard label="Aprovadas" value={totals.approved} tone="#15964d" />
        </View>
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>Vistorias</Text>
            <Pressable onPress={onRefresh}>
              <Ionicons name="refresh" size={22} color="#0b74de" />
            </Pressable>
          </View>
          {inspections.length === 0 && <Text style={styles.muted}>Nenhuma vistoria registrada.</Text>}
          {inspections.map((inspection) => (
            <View style={styles.inspectionRow} key={inspection.id}>
              <View style={styles.roundIcon}>
                <Ionicons name="bus-outline" size={21} color="#fff" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>{inspection.driver_name || 'Motorista não informado'}</Text>
                <Text style={styles.rowSub}>
                  {inspection.truck_plate || 'Sem cavalo'} / {inspection.trailer_plate || 'Sem carreta'}
                </Text>
                <Text style={styles.badge}>{mobileStatusLabel(inspection.status)}</Text>
              </View>
            </View>
          ))}
        </View>
      </ScrollView>
      <View style={[styles.footerActions, { bottom: Math.max(18, insets.bottom + 12) }]}>
        <Pressable style={styles.primaryButton} onPress={onNewInspection}>
          <Ionicons name="add" size={22} color="#fff" />
          <Text style={styles.primaryText}>Nova vistoria</Text>
        </Pressable>
      </View>
    </View>
  );
}

function DriverMobileNotice({ user, profilePhoto, onOpenProfile, onLogout }) {
  const insets = useSafeAreaInsets();

  return (
    <View style={styles.screen}>
      <Header
        title={`Olá, ${getFirstName(user)}!`}
        onOpenNotifications={() => {}}
        onOpenProfile={onOpenProfile}
        notificationCount={0}
        profilePhoto={profilePhoto}
      />
      <View style={[styles.content, styles.driverNoticeWrap, { paddingBottom: 24 + insets.bottom }]}>
        <View style={styles.driverNoticeCard}>
          <View style={styles.driverNoticeIcon}>
            <Ionicons name="calendar-outline" size={34} color="#0b74de" />
          </View>
          <Text style={styles.driverNoticeTitle}>Acesso de motorista</Text>
          <Text style={styles.driverNoticeText}>
            Este app é usado pelos vistoriadores para realizar checklists. Para agendar sua vistoria, acesse o painel web com esta mesma conta.
          </Text>
          <Pressable style={[styles.secondaryButton, styles.driverNoticeButton]} onPress={onLogout}>
            <Ionicons name="log-out-outline" size={20} color="#0b2742" />
            <Text style={styles.secondaryText}>Sair da conta</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

function DriverHomeScreen({ user, profilePhoto, schedules = [], inspections = [], inspectionTypes = [], onStartInspection, onStartTypedInspection, onOpenScheduleForm, onOpenInspection, notifications = [], onOpenNotifications, onRefresh, onOpenProfile }) {
  const insets = useSafeAreaInsets();
  const autochecks = inspections.filter((inspection) => String(inspection.type || '').toLowerCase().includes('autocheck'));
  const driverTypes = inspectionTypes.filter((type) => (
    type.active !== false
    && !isScheduleInspectionType(type)
    && (type.permissions?.create || []).includes('driver')
  ));

  return (
    <View style={styles.screen}>
      <Header
        title={`Olá, ${getFirstName(user)}!`}
        onOpenNotifications={onOpenNotifications}
        onOpenProfile={onOpenProfile}
        notificationCount={notifications.length}
        profilePhoto={profilePhoto}
      />
      <ScrollView contentContainerStyle={[styles.homeContent, { paddingBottom: 24 + insets.bottom }]} showsVerticalScrollIndicator={false}>
        <View style={styles.homeActions}>
          <PrimaryHomeAction
            icon="calendar-outline"
            title="Agendar vistoria"
            subtitle="Solicitar uma data para a equipe"
            onPress={onOpenScheduleForm}
          />
          {driverTypes.length > 0 ? driverTypes.map((type) => (
            <PrimaryHomeAction
              key={type.id || type.name}
              icon={inspectionIconName(type)}
              title={type.name || 'Nova vistoria'}
              subtitle="Preencher vistoria agora"
              onPress={() => onStartTypedInspection(type)}
              tone={type.color || '#0f9f5f'}
            />
          )) : (
            <PrimaryHomeAction
              icon="clipboard-outline"
              title="Fazer vistoria Autocheck"
              subtitle="Preencher vistoria agora"
              onPress={onStartInspection}
              tone="#0f9f5f"
            />
          )}
        </View>
        <CompactListCard
          title="Meus Agendamentos"
          emptyText="Nenhum agendamento enviado."
          onRefresh={onRefresh}
          items={schedules}
          renderItem={(schedule) => (
            <CompactStatusRow
              key={schedule.id}
              icon="calendar-outline"
              title={schedule.truck_plate || 'Sem placa'}
              subtitle={formatShortDate(schedule.scheduled_date)}
              status={driverScheduleStatusLabel(schedule.status)}
            />
          )}
        />

        <CompactListCard
          title="Meus Checklists Autocheck"
          emptyText="Nenhum checklist enviado."
          items={autochecks}
          renderItem={(inspection) => (
            <CompactStatusRow
              key={inspection.id}
              icon="clipboard-outline"
              title={inspection.truck_plate || 'Sem placa'}
              subtitle={formatShortDate(inspection.created_at)}
              status={driverInspectionStatusLabel(inspection.status)}
              onPress={() => onOpenInspection(inspection)}
            />
          )}
        />
      </ScrollView>
    </View>
  );
}

function DriverScheduleFormScreen({ user, profilePhoto, onCreateSchedule, onBack, onNotice }) {
  const insets = useSafeAreaInsets();
  const today = new Date().toISOString().slice(0, 10);
  const [form, setForm] = useState({
    truck_plate: '',
    trailer_plate: '',
    scheduled_date: today,
    scheduled_time: '',
    notes: '',
  });
  const [saving, setSaving] = useState(false);
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [timePickerOpen, setTimePickerOpen] = useState(false);

  function update(field, value) {
    const nextValue = field.includes('plate') ? formatPlate(value) : value;
    setForm((current) => ({ ...current, [field]: nextValue }));
  }

  async function submit() {
    if (!form.truck_plate.trim() || !form.trailer_plate.trim() || !form.scheduled_date.trim()) {
      onNotice?.('Agendamento', 'Informe as placas e o dia da vistoria.', 'warning');
      return;
    }
    if (!isValidPlate(form.truck_plate) || !isValidPlate(form.trailer_plate)) {
      onNotice?.('Agendamento', 'Placa inválida. Verifique e tente novamente.', 'warning');
      return;
    }
    setSaving(true);
    try {
      await onCreateSchedule({
        ...form,
        truck_plate: formatPlate(form.truck_plate),
        trailer_plate: formatPlate(form.trailer_plate),
      });
      setForm({
        truck_plate: '',
        trailer_plate: '',
        scheduled_date: today,
        scheduled_time: '',
        notes: '',
      });
      onNotice?.('Agendamento enviado', 'Sua vistoria foi solicitada e já aparece para a equipe.', 'success');
      onBack();
    } catch (error) {
      onNotice?.('Agendamento', error.message || 'Não foi possível agendar a vistoria.', 'danger');
    } finally {
      setSaving(false);
    }
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.screen}>
      <Header
        title="Agendar vistoria"
        subtitle={getFirstName(user)}
        onBack={onBack}
        profilePhoto={profilePhoto}
      />
      <ScrollView contentContainerStyle={[styles.homeContent, { paddingBottom: 24 + insets.bottom }]} keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Dados da solicitação</Text>

          <View style={styles.scheduleFields}>
            <View style={styles.scheduleField}>
              <Text style={styles.inputLabel}>Placa cavalo</Text>
              <TextInput value={form.truck_plate} onChangeText={(value) => update('truck_plate', value)} placeholder="ABC-1234" placeholderTextColor="#9aa7bb" autoCapitalize="characters" style={styles.formInput} />
            </View>

            <View style={styles.scheduleField}>
              <Text style={styles.inputLabel}>Placa carreta</Text>
              <TextInput value={form.trailer_plate} onChangeText={(value) => update('trailer_plate', value)} placeholder="ABC-1234" placeholderTextColor="#9aa7bb" autoCapitalize="characters" style={styles.formInput} />
            </View>

            <View style={styles.formGrid}>
              <View style={styles.formGridItem}>
                <Text style={styles.inputLabel}>Dia</Text>
                <Pressable style={styles.pickerInput} onPress={() => setDatePickerOpen(true)}>
                  <Text style={styles.pickerInputText}>{formatScheduleDate(form.scheduled_date)}</Text>
                  <Ionicons name="calendar-outline" size={19} color="#0b74de" />
                </Pressable>
              </View>
              <View style={styles.formGridItem}>
                <Text style={styles.inputLabel}>Horário</Text>
                <Pressable style={styles.pickerInput} onPress={() => setTimePickerOpen(true)}>
                  <Text style={styles.pickerInputText}>{form.scheduled_time || 'Selecionar'}</Text>
                  <Ionicons name="time-outline" size={19} color="#0b74de" />
                </Pressable>
              </View>
            </View>

            <View style={styles.scheduleField}>
              <Text style={styles.inputLabel}>Observações</Text>
              <TextInput value={form.notes} onChangeText={(value) => update('notes', value)} placeholder="Observações" placeholderTextColor="#9aa7bb" multiline style={[styles.formInput, styles.textArea]} />
            </View>
          </View>

          <Pressable style={[styles.primaryButton, styles.fullWidthButton, saving && styles.disabledButton]} onPress={submit} disabled={saving}>
            {saving ? <ActivityIndicator color="#fff" /> : <Ionicons name="calendar-outline" size={20} color="#fff" />}
            <Text style={styles.primaryText}>{saving ? 'Enviando...' : 'Agendar vistoria'}</Text>
          </Pressable>
        </View>
      </ScrollView>
      <DatePickerModal
        visible={datePickerOpen}
        value={form.scheduled_date}
        onSelect={(value) => {
          update('scheduled_date', value);
          setDatePickerOpen(false);
        }}
        onClose={() => setDatePickerOpen(false)}
      />
      <TimePickerModal
        visible={timePickerOpen}
        value={form.scheduled_time}
        onSelect={(value) => {
          update('scheduled_time', value);
          setTimePickerOpen(false);
        }}
        onClose={() => setTimePickerOpen(false)}
      />
    </KeyboardAvoidingView>
  );
}

function PrimaryHomeAction({ icon, title, subtitle, onPress, tone = '#0b74de' }) {
  return (
    <Pressable style={({ pressed }) => [styles.homeActionCard, pressed && styles.rowPressed]} onPress={onPress} accessibilityRole="button">
      <View style={[styles.homeActionIcon, { backgroundColor: tone }]}>
        <Ionicons name={icon} size={25} color="#fff" />
      </View>
      <View style={styles.rowText}>
        <Text style={styles.homeActionTitle}>{title}</Text>
        <Text style={styles.homeActionSubtitle}>{subtitle}</Text>
      </View>
      <Ionicons name="chevron-forward" size={21} color="#9aa7bb" />
    </Pressable>
  );
}

function CompactListCard({ title, emptyText, items = [], renderItem, onRefresh }) {
  return (
    <View style={styles.compactCard}>
      <View style={styles.cardHeader}>
        <Text style={styles.cardTitle}>{title}</Text>
        {onRefresh ? (
          <Pressable style={styles.smallIconButton} onPress={onRefresh}>
            <Ionicons name="refresh" size={18} color="#0b74de" />
          </Pressable>
        ) : null}
      </View>
      {items.length === 0 ? <Text style={styles.compactEmpty}>{emptyText}</Text> : items.slice(0, 8).map(renderItem)}
    </View>
  );
}

function CompactStatusRow({ icon, title, subtitle, status, onPress }) {
  const content = (
    <>
      <View style={styles.compactRowIcon}>
        <Ionicons name={icon} size={18} color="#0b74de" />
      </View>
      <View style={styles.rowText}>
        <Text style={styles.compactRowTitle}>{title}</Text>
        <Text style={styles.compactRowSub}>{subtitle || '-'}</Text>
      </View>
      <Text style={styles.compactStatus}>{status}</Text>
    </>
  );

  if (onPress) {
    return (
      <Pressable style={({ pressed }) => [styles.compactRow, pressed && styles.rowPressed]} onPress={onPress}>
        {content}
      </Pressable>
    );
  }

  return <View style={styles.compactRow}>{content}</View>;
}

function DatePickerModal({ visible, value, onSelect, onClose }) {
  const insets = useSafeAreaInsets();
  const days = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return Array.from({ length: 35 }, (_, index) => {
      const date = new Date(start);
      date.setDate(start.getDate() + index);
      return date.toISOString().slice(0, 10);
    });
  }, []);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={[styles.modalOverlay, { paddingTop: 18 + insets.top, paddingBottom: 18 + insets.bottom }]}>
        <View style={styles.datePickerModal}>
          <View style={styles.modalHeaderRow}>
            <Text style={styles.modalTitle}>Selecionar data</Text>
            <Pressable onPress={onClose} style={styles.smallIconButton}>
              <Ionicons name="close" size={20} color="#0b2742" />
            </Pressable>
          </View>
          <ScrollView style={styles.dateScroll} contentContainerStyle={styles.dateGrid}>
            {days.map((day) => {
                const selected = day === value;
                return (
                  <Pressable key={day} style={[styles.dateOption, selected && styles.dateOptionSelected]} onPress={() => onSelect(day)}>
                    <Text style={[styles.dateWeekday, selected && styles.dateOptionTextSelected]}>{weekdayLabel(day)}</Text>
                    <Text style={[styles.dateDay, selected && styles.dateOptionTextSelected]}>{day.slice(8, 10)}</Text>
                    <Text style={[styles.dateMonth, selected && styles.dateOptionTextSelected]}>{monthLabel(day)}</Text>
                  </Pressable>
                );
              })}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function TimePickerModal({ visible, value, onSelect, onClose }) {
  const insets = useSafeAreaInsets();
  const options = useMemo(() => {
    const times = [];
    for (let hour = 6; hour <= 20; hour += 1) {
      for (const minute of [0, 15, 30, 45]) {
        times.push(`${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`);
      }
    }
    return times;
  }, []);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={[styles.modalOverlay, { paddingTop: 18 + insets.top, paddingBottom: 18 + insets.bottom }]}>
        <View style={styles.pickerModal}>
          <View style={styles.modalHeaderRow}>
            <Text style={styles.modalTitle}>Selecionar horário</Text>
            <Pressable onPress={onClose} style={styles.smallIconButton}>
              <Ionicons name="close" size={20} color="#0b2742" />
            </Pressable>
          </View>
          <ScrollView style={styles.timeList} contentContainerStyle={styles.timeListContent}>
            {options.map((time) => (
              <Pressable key={time} style={[styles.timeOption, time === value && styles.timeOptionSelected]} onPress={() => onSelect(time)}>
                <Ionicons name="time-outline" size={18} color={time === value ? '#fff' : '#0b74de'} />
                <Text style={[styles.timeOptionText, time === value && styles.timeOptionTextSelected]}>{time}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function InspectorHomeScreen({ user, inspections, scheduleRequests = [], inspectionTypes = [], onNewInspection, onStartTypedInspection, onStartScheduledInspection, onOpenInspection, notifications, onOpenNotifications, onOpenProfile, profilePhoto }) {
  const insets = useSafeAreaInsets();
  const scrollRef = useRef(null);
  const inspectorTypes = inspectionTypes.filter((type) => (
    type.active !== false
    && !isScheduleInspectionType(type)
    && (type.permissions?.create || []).some((role) => ['inspector', 'app', 'admin'].includes(role))
  ));

  return (
    <View style={styles.screen}>
      <Header
        title={`Olá, ${getFirstName(user)}!`}
        onOpenNotifications={onOpenNotifications}
        onOpenProfile={onOpenProfile}
        notificationCount={notifications.length}
        profilePhoto={profilePhoto}
      />
      <ScrollView ref={scrollRef} contentContainerStyle={[styles.homeContent, { paddingBottom: 24 + insets.bottom }]} showsVerticalScrollIndicator={false}>
        <View style={styles.homeActions}>
          <PrimaryHomeAction
            icon="calendar-outline"
            title="Agendamentos designados"
            subtitle={`${scheduleRequests.length} vistoria(s) para realizar`}
            onPress={() => scrollRef.current?.scrollTo({ y: 120, animated: true })}
          />
          {inspectorTypes.length > 0 ? inspectorTypes.map((type) => (
            <PrimaryHomeAction
              key={type.id || type.name}
              icon={inspectionIconName(type, 'add-circle-outline')}
              title={type.name || 'Nova vistoria'}
              subtitle="Criar vistoria avulsa"
              onPress={() => onStartTypedInspection(type)}
              tone={type.color || '#0f9f5f'}
            />
          )) : (
            <PrimaryHomeAction
              icon="add-circle-outline"
              title="Nova vistoria"
              subtitle="Criar vistoria avulsa"
              onPress={onNewInspection}
              tone="#0f9f5f"
            />
          )}
        </View>
        <CompactListCard
          title="Vistorias designadas"
          emptyText="Nenhuma vistoria designada."
          items={scheduleRequests}
          renderItem={(request) => (
            <CompactStatusRow
              key={request.id}
              icon="calendar-outline"
              title={request.driver_name || 'Motorista'}
              subtitle={`${request.truck_plate || 'Sem placa'} · ${formatShortDate(request.scheduled_date)}`}
              status={scheduleStatusLabel(request.status)}
              onPress={() => onStartScheduledInspection(request)}
            />
          )}
        />

        <CompactListCard
          title="Histórico realizado"
          emptyText="Nenhuma vistoria realizada."
          items={inspections}
          renderItem={(inspection) => (
            <CompactStatusRow
              key={inspection.id}
              icon="clipboard-outline"
              title={inspection.driver_name || 'Motorista'}
              subtitle={`${inspection.truck_plate || 'Sem placa'} · ${formatShortDate(inspection.created_at)}`}
              status={driverInspectionStatusLabel(inspection.status)}
              onPress={() => onOpenInspection(inspection)}
            />
          )}
        />
      </ScrollView>
    </View>
  );
}

function AdminAppHomeScreen({ user, profilePhoto, notifications, onOpenNotifications, onOpenProfile }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={styles.screen}>
      <Header
        title={`Olá, ${getFirstName(user)}!`}
        onOpenNotifications={onOpenNotifications}
        onOpenProfile={onOpenProfile}
        notificationCount={notifications.length}
        profilePhoto={profilePhoto}
      />
      <ScrollView contentContainerStyle={[styles.homeContent, { paddingBottom: 24 + insets.bottom }]}>
        <View style={styles.adminNoticeCard}>
          <View style={styles.driverNoticeIcon}>
            <Ionicons name="desktop-outline" size={32} color="#0b74de" />
          </View>
          <Text style={styles.driverNoticeTitle}>Painel web</Text>
          <Text style={styles.driverNoticeText}>O perfil Admin gerencia vistorias pelo painel web. No app, você pode acompanhar notificações e dados do perfil.</Text>
        </View>
      </ScrollView>
    </View>
  );
}

function InspectionDetailScreen({ inspection, onBack }) {
  const insets = useSafeAreaInsets();
  const tone = statusTone(inspection.status);
  const photos = inspection.inspection_photos || [];
  const applicable = inspection.applicable || {};
  const issues = applicable.__nonconformities || {};

  return (
    <View style={styles.screen}>
      <Header title="Detalhes da vistoria" subtitle={mobileStatusLabel(inspection.status)} onBack={onBack} />
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: 28 + insets.bottom }]}>
        <View style={styles.card}>
          <View style={styles.detailTitleRow}>
            <View style={[styles.roundIcon, { backgroundColor: tone.background }]}>
              <Ionicons name={tone.icon} size={22} color="#fff" />
            </View>
            <View style={styles.rowText}>
              <Text style={styles.rowTitle}>{inspection.driver_name || 'Motorista não informado'}</Text>
              <Text style={styles.rowSub}>
                {inspection.truck_plate || 'Sem cavalo'} / {inspection.trailer_plate || 'Sem carreta'}
              </Text>
              <View style={[styles.badge, { backgroundColor: tone.soft }]}>
                <Text style={[styles.badgeText, { color: tone.text }]}>{mobileStatusLabel(inspection.status)}</Text>
              </View>
            </View>
          </View>
          <View style={styles.detailGrid}>
            <InfoPill label="Criada em" value={formatInspectionDate(inspection.created_at)} />
            <InfoPill label="Finalizada em" value={formatInspectionDate(inspection.completed_at)} />
          </View>
          {!!inspection.observations && (
            <View style={styles.detailBlock}>
              <Text style={styles.label}>Observação</Text>
              <Text style={styles.detailText}>{inspection.observations}</Text>
            </View>
          )}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Itens registrados</Text>
          {requiredPhotoItems.map((item) => (
            <DetailItemRow key={item} label={item} issue={issues[item]} photos={photosForLabel(photos, item)} />
          ))}
          {applicablePhotoItems.map((item) => (
            <DetailItemRow
              key={item}
              label={item}
              issue={issues[item]}
              photos={photosForLabel(photos, item)}
              notApplicable={!applicable[item]}
            />
          ))}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Assinatura</Text>
          <SignaturePreview paths={inspection.signature_data || []} />
          <Text style={styles.signatureCaption}>ASSINATURA DO VISTORIADOR</Text>
        </View>
      </ScrollView>
    </View>
  );
}

function InfoPill({ label, value }) {
  return (
    <View style={styles.infoPill}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{value || '-'}</Text>
    </View>
  );
}

function DetailItemRow({ label, issue, photos, notApplicable }) {
  const isIssue = issue?.answer === 'nao_conforme';
  const status = notApplicable ? 'N/A' : isIssue ? 'Não conforme' : 'Conforme';
  const icon = notApplicable ? 'remove-circle-outline' : isIssue ? 'alert-circle-outline' : 'checkmark-circle-outline';
  const color = notApplicable ? '#6b7890' : isIssue ? '#c62842' : '#128144';

  return (
    <View style={styles.detailItem}>
      <Ionicons name={icon} size={20} color={color} />
      <View style={styles.rowText}>
        <Text style={styles.detailItemTitle}>{label}</Text>
        <Text style={[styles.detailItemStatus, { color }]}>{status}</Text>
        {!!issue?.note && <Text style={styles.detailText}>{issue.note}</Text>}
        <Text style={styles.detailPhotoText}>{photos.length ? `${photos.length} anexo(s)` : 'Sem anexo visivel'}</Text>
        <DetailPhotoStrip photos={photos} />
      </View>
    </View>
  );
}

function DetailPhotoStrip({ photos }) {
  const visiblePhotos = (photos || []).map((photo) => photo.public_url || photo.local_uri || photo.storage_path).filter(Boolean).slice(0, 4);
  if (!visiblePhotos.length) return null;

  return (
    <View style={styles.detailPhotoStrip}>
      {visiblePhotos.map((uri, index) => (
        <Image key={`${uri}-${index}`} source={{ uri }} style={styles.detailPhotoThumb} />
      ))}
    </View>
  );
}

function SignaturePreview({ paths }) {
  return (
    <View style={styles.signaturePreview}>
      <Svg width="100%" height="100%" viewBox="0 0 320 150">
        {(paths || []).map((path, index) => (
          <Polyline
            key={`${index}-${path.length}`}
            points={(path || []).map((point) => `${point.x},${point.y}`).join(' ')}
            fill="none"
            stroke="#1f2a44"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
      </Svg>
      {!paths?.length && (
        <View style={[styles.signaturePlaceholder, styles.noPointerEvents]}>
          <Text style={styles.signaturePlaceholderText}>Assinatura não encontrada</Text>
        </View>
      )}
    </View>
  );
}

function CleanInspectionDetailScreen({ inspection, onBack, onOpenMedia }) {
  const insets = useSafeAreaInsets();
  const tone = statusTone(inspection.status);
  const photos = inspection.inspection_photos || [];
  const applicable = inspection.applicable || {};
  const issues = applicable.__nonconformities || {};

  return (
    <View style={styles.screen}>
      <Header title="Detalhes da vistoria" subtitle={mobileStatusLabel(inspection.status)} onBack={onBack} />
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: 28 + insets.bottom }]}>
        <View style={styles.card}>
          <View style={styles.detailTitleRow}>
            <View style={[styles.roundIcon, { backgroundColor: tone.background }]}>
              <Ionicons name={tone.icon} size={22} color="#fff" />
            </View>
            <View style={styles.rowText}>
              <Text style={styles.rowTitle}>{inspection.driver_name || 'Motorista não informado'}</Text>
              <Text style={styles.rowSub}>
                {inspection.truck_plate || 'Sem cavalo'} / {inspection.trailer_plate || 'Sem carreta'}
              </Text>
              <View style={[styles.badge, { backgroundColor: tone.soft }]}>
                <Text style={[styles.badgeText, { color: tone.text }]}>{mobileStatusLabel(inspection.status)}</Text>
              </View>
            </View>
          </View>
          <View style={styles.detailGrid}>
            <InfoPill label="Criada em" value={formatInspectionDate(inspection.created_at)} />
            <InfoPill label="Finalizada em" value={formatInspectionDate(inspection.completed_at)} />
          </View>
          {!!inspection.observations && (
            <View style={styles.detailBlock}>
              <Text style={styles.label}>Observação</Text>
              <Text style={styles.detailText}>{cleanObservation(inspection.observations)}</Text>
            </View>
          )}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Itens registrados</Text>
          {requiredPhotoItems.map((item) => (
            <CleanDetailItemRow key={item} label={item} issue={issues[item]} photos={photosForLabel(photos, item)} onOpenMedia={onOpenMedia} />
          ))}
          {applicablePhotoItems.map((item) => (
            <CleanDetailItemRow
              key={item}
              label={item}
              issue={issues[item]}
              photos={photosForLabel(photos, item)}
              notApplicable={!applicable[item]}
              onOpenMedia={onOpenMedia}
            />
          ))}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Assinatura</Text>
          <CleanSignaturePreview paths={inspection.signature_data || []} />
          <Text style={styles.signatureCaption}>ASSINATURA DO VISTORIADOR</Text>
        </View>
      </ScrollView>
    </View>
  );
}

function CleanDetailItemRow({ label, issue, photos, notApplicable, onOpenMedia }) {
  const isIssue = issue?.answer === 'nao_conforme';
  const status = notApplicable ? 'N/A' : isIssue ? 'Não conforme' : 'Conforme';
  const icon = notApplicable ? 'remove-circle-outline' : isIssue ? 'alert-circle-outline' : 'checkmark-circle-outline';
  const color = notApplicable ? '#6b7890' : isIssue ? '#c62842' : '#128144';

  return (
    <View style={styles.detailItem}>
      <Ionicons name={icon} size={20} color={color} />
      <View style={styles.rowText}>
        <Text style={styles.detailItemTitle}>{label}</Text>
        <Text style={[styles.detailItemStatus, { color }]}>{status}</Text>
        {!!issue?.note && <Text style={styles.detailText}>{issue.note}</Text>}
        <Text style={styles.detailPhotoText}>{photos.length ? `${photos.length} anexo(s)` : 'Sem anexo visível'}</Text>
        <CleanDetailPhotoStrip photos={photos} onOpenMedia={onOpenMedia} />
      </View>
    </View>
  );
}

function CleanDetailPhotoStrip({ photos, onOpenMedia }) {
  const visiblePhotos = (photos || [])
    .map((photo) => photo.public_url || photo.local_uri || '')
    .filter(Boolean)
    .slice(0, 4);
  if (!visiblePhotos.length) return null;

  return (
    <View style={styles.detailPhotoStrip}>
      {visiblePhotos.map((uri, index) => (
        <Pressable key={`${uri}-${index}`} onPress={() => onOpenMedia(uri)}>
          <Image source={{ uri }} style={styles.detailPhotoThumb} />
        </Pressable>
      ))}
    </View>
  );
}

function CleanSignaturePreview({ paths }) {
  return (
    <View style={styles.signaturePreview}>
      <Svg width="100%" height="100%" viewBox="0 0 320 150">
        {(paths || []).map((path, index) => (
          <Polyline
            key={`${index}-${path.length}`}
            points={(path || []).map((point) => `${point.x},${point.y}`).join(' ')}
            fill="none"
            stroke="#1f2a44"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
      </Svg>
      {!paths?.length && (
        <View style={[styles.signaturePlaceholder, styles.noPointerEvents]}>
          <Text style={styles.signaturePlaceholderText}>Assinatura não encontrada</Text>
        </View>
      )}
    </View>
  );
}

function ChecklistScreen({ step, setStep, draft, setDraft, onBack, onFinish, validateStep, saving, updateNonconformity, fieldErrors, setFieldErrors, lockDriverName = false, lockInspectorName = false }) {
  const insets = useSafeAreaInsets();
  const update = (field, value) => {
    setDraft((current) => ({ ...current, [field]: value }));
    setFieldErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  };
  const next = () => {
    if (!validateStep(step)) return;
    setStep((current) => Math.min(3, current + 1));
  };
  const previous = () => (step === 1 ? onBack() : setStep((current) => Math.max(1, current - 1)));
  const updateAppField = (field, value) => {
    const key = itemKey(field);
    const type = String(field.field_type || '');
    if (field.id === 'driver_name' || type === 'driver') update('driver_name', value);
    else if (field.id === 'inspector_name' || type === 'inspector') update('inspector_name', value);
    else if (field.id === 'truck_plate' || type === 'truck_plate') update('truck_plate', formatPlate(value));
    else if (field.id === 'trailer_plate' || type === 'trailer_plate') update('trailer_plate', formatPlate(value));
    else if (field.id === 'observations' || type === 'observation') update('observations', value);
    else {
      setDraft((current) => ({
        ...current,
        dynamic_values: { ...(current.dynamic_values || {}), [key]: value },
      }));
      setFieldErrors((current) => {
        if (!current[key]) return current;
        const nextErrors = { ...current };
        delete nextErrors[key];
        return nextErrors;
      });
    }
  };
  const appFieldValue = (field) => {
    const type = String(field.field_type || '');
    if (field.id === 'driver_name' || type === 'driver') return draft.driver_name;
    if (field.id === 'inspector_name' || type === 'inspector') return draft.inspector_name;
    if (field.id === 'truck_plate' || type === 'truck_plate') return draft.truck_plate;
    if (field.id === 'trailer_plate' || type === 'trailer_plate') return draft.trailer_plate;
    if (field.id === 'observations' || type === 'observation') return draft.observations;
    if (type === 'date') return draft.dynamic_values?.[itemKey(field)] || new Date().toLocaleDateString('pt-BR');
    if (type === 'time') return draft.dynamic_values?.[itemKey(field)] || new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    return String(draft.dynamic_values?.[itemKey(field)] || '');
  };
  const canEditAppField = (field) => {
    const type = String(field.field_type || '');
    if (field.id === 'driver_name' || type === 'driver') return !lockDriverName;
    if (field.id === 'inspector_name' || type === 'inspector') return !lockInspectorName;
    if (type === 'date' || type === 'time') return false;
    return true;
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.screen}>
      <Header title="Nova vistoria" subtitle={`Etapa ${step} de 3`} onBack={previous} />
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: 28 + insets.bottom }]} keyboardShouldPersistTaps="handled">
        <Progress step={step} total={3} />
        {step === 1 && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Dados da vistoria</Text>
            {appStepFields(draft.checklist_model_snapshot).map((field) => {
              const key = itemKey(field);
              const type = String(field.field_type || '');
              const isPlate = ['plate', 'truck_plate', 'trailer_plate'].includes(type) || ['truck_plate', 'trailer_plate'].includes(field.id);
              const locked = !canEditAppField(field);
              return (
                <Field
                  key={key}
                  label={field.label}
                  value={appFieldValue(field)}
                  onChangeText={(value) => updateAppField(field, value)}
                  autoCapitalize={isPlate ? 'characters' : 'sentences'}
                  maxLength={isPlate ? 8 : undefined}
                  keyboardType={type === 'number' ? 'numeric' : 'default'}
                  multiline={['text', 'observation'].includes(type)}
                  error={fieldErrors[key]}
                  editable={!locked}
                  helper={locked ? 'Preenchido automaticamente pelo sistema.' : isPlate ? 'Formato: ABC-1234 ou ABC-1D23' : field.required ? 'Campo obrigatório' : ''}
                />
              );
            })}
          </View>
        )}
        {step === 2 && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Fotos obrigatórias</Text>
            {evidencePhotoItems(draft.checklist_model_snapshot).length === 0 && (
              <Text style={styles.muted}>Nenhuma evidência obrigatória configurada para este tipo de vistoria.</Text>
            )}
            {evidencePhotoItems(draft.checklist_model_snapshot).map((item) => {
              const key = itemKey(item);
              return (
              <InspectionItem
                key={key}
                item={item}
                photo={draft.photos[key]}
                nonconformity={draft.nonconformities[key]}
                onPick={(photo) => setDraft((current) => ({
                  ...current,
                  photos: { ...current.photos, [key]: [...normalizePhotoList(current.photos[key]), ...normalizePhotoList(photo)].slice(0, Math.max(1, Number(item.max_photos) || 30)) },
                }))}
                onNonconformityChange={(patch) => updateNonconformity(key, patch)}
              />
            );
            })}
          </View>
        )}
        {step === 3 && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Itens aplicáveis</Text>
            {applicableStepItems(draft.checklist_model_snapshot).map((item) => {
              const key = itemKey(item);
              return (
              <ApplicablePhoto
                item={item}
                key={key}
                label={`${item.code ? `${item.code} - ` : ''}${item.label}`}
                applicable={draft.applicable[key]}
                photo={draft.applicable_photos[key]}
                onApplicableChange={(value) => setDraft((current) => ({
                  ...current,
                  applicable: { ...current.applicable, [key]: value },
                  applicable_photos: value
                    ? current.applicable_photos
                    : { ...current.applicable_photos, [key]: [] },
                }))}
                onPick={(photo) => setDraft((current) => ({
                  ...current,
                  applicable_photos: { ...current.applicable_photos, [key]: [...normalizePhotoList(current.applicable_photos[key]), ...normalizePhotoList(photo)].slice(0, Math.max(1, Number(item.max_photos) || 30)) },
                }))}
                nonconformity={draft.nonconformities[key]}
                onNonconformityChange={(patch) => updateNonconformity(key, patch)}
              />
            );
            })}
            {observationConfig(draft.checklist_model_snapshot).active !== false && observationConfig(draft.checklist_model_snapshot).show_in_app !== false && (
              <Field
                label={observationConfig(draft.checklist_model_snapshot).label || 'Campo de Observação'}
                value={draft.observations}
                onChangeText={(value) => update('observations', value)}
                multiline
                placeholder={observationConfig(draft.checklist_model_snapshot).placeholder || 'Campo de Observação'}
                helper={observationConfig(draft.checklist_model_snapshot).required ? 'Campo obrigatório' : ''}
              />
            )}
            {signatureConfig(draft.checklist_model_snapshot).active !== false && signatureConfig(draft.checklist_model_snapshot).show_in_app !== false && (
              <SignaturePad
                value={draft.signature_paths}
                onChange={(paths) => update('signature_paths', paths)}
                label={signatureConfig(draft.checklist_model_snapshot).label || 'Assinatura do Vistoriador'}
                helper={signatureConfig(draft.checklist_model_snapshot).help_text || (signatureConfig(draft.checklist_model_snapshot).required !== false ? 'Obrigatório para finalizar a vistoria.' : '')}
              />
            )}
          </View>
        )}
        <View style={styles.checklistActionRow}>
          <Pressable style={styles.secondaryButton} onPress={previous}>
            <Text style={styles.secondaryText}>Anterior</Text>
          </Pressable>
          <Pressable
            style={[styles.primaryButton, saving && styles.disabledButton]}
          onPress={step === 3 ? onFinish : next}
          disabled={saving}
        >
          {saving && <ActivityIndicator color="#fff" />}
          <Text style={styles.primaryText}>{saving ? 'Salvando...' : step === 3 ? 'Finalizar' : 'Próximo'}</Text>
        </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Header({ title, subtitle, onBack, onOpenNotifications, onOpenProfile, notificationCount = 0, profilePhoto }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.header, { paddingTop: Math.max(18, insets.top + 10) }]}>
      <View style={styles.headerRow}>
        {onBack ? (
          <Pressable onPress={onBack} style={styles.iconButton}>
            <Ionicons name="chevron-back" size={26} color="#fff" />
          </Pressable>
        ) : null}
        {onOpenProfile ? (
          <Pressable style={styles.profileButton} onPress={onOpenProfile}>
            {profilePhoto ? (
              <Image source={{ uri: profilePhoto }} style={styles.profileButtonImage} />
            ) : (
              <Ionicons name="person" size={23} color="#fff" />
            )}
          </Pressable>
        ) : null}
        <View style={styles.headerTextWrap}>
          <Text style={styles.headerTitle} numberOfLines={2} ellipsizeMode="tail">{title}</Text>
          {subtitle ? <Text style={styles.headerSubtitle}>{subtitle}</Text> : null}
        </View>
        {onOpenNotifications ? (
          <Pressable style={styles.headerIconButton} onPress={onOpenNotifications}>
            <Ionicons name="notifications-outline" size={23} color="#fff" />
            {notificationCount > 0 && <Text style={styles.notificationBadge}>{notificationCount}</Text>}
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function SummaryCard({ label, value, tone }) {
  return (
    <View style={styles.summaryCard}>
      <Ionicons name="bus-outline" size={30} color="#1f2a44" />
      <Text style={[styles.summaryValue, { color: tone }]}>{value}</Text>
      <Text style={styles.summaryLabel}>{label}</Text>
    </View>
  );
}

function CompactSummaryCard({ label, value, tone, icon }) {
  return (
    <View style={styles.summaryCard}>
      <View style={[styles.summaryIcon, { backgroundColor: `${tone}18` }]}>
        <Ionicons name={icon} size={20} color={tone} />
      </View>
      <View>
        <Text style={[styles.summaryValue, { color: tone }]}>{value}</Text>
        <Text style={styles.summaryLabel}>{label}</Text>
      </View>
    </View>
  );
}

function NotificationsModal({ visible, notifications, onClose, onClear, onOpenInspection, onRefresh }) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.modalOverlay}>
        <View style={styles.appModal}>
          <View style={styles.modalHeaderRow}>
            <View style={styles.notificationTitleWrap}>
              <Text style={styles.modalTitle}>Notificações</Text>
              <Text style={styles.notificationSummary}>{notifications.length ? `${notifications.length} aviso(s) recentes` : 'Nada novo por enquanto'}</Text>
            </View>
            <Pressable onPress={onClose}>
              <Ionicons name="close" size={24} color="#1f2a44" />
            </Pressable>
          </View>
          {notifications.length === 0 ? (
            <View style={styles.notificationEmptyBox}>
              <Ionicons name="notifications-outline" size={30} color="#0b74de" />
              <Text style={styles.emptyTitle}>Nenhuma notificação recebida</Text>
              <Text style={styles.emptyText}>Quando houver aprovação, reprovação ou aviso da vistoria, ele aparece aqui.</Text>
            </View>
          ) : (
            <ScrollView style={styles.notificationList}>
              {notifications.map((notification) => (
                <Pressable
                  style={styles.notificationItem}
                  key={notification.id}
                  onPress={() => notification.inspectionId && onOpenInspection(notification.inspectionId)}
                  disabled={!notification.inspectionId}
                >
                  <View style={styles.notificationIcon}>
                    <Ionicons name={notification.inspectionId ? 'clipboard-outline' : 'notifications-outline'} size={18} color="#0b74de" />
                  </View>
                  <View style={styles.notificationTextWrap}>
                    <Text style={styles.notificationTitle}>{notification.title}</Text>
                    <Text style={styles.notificationBody}>{notification.body}</Text>
                    <Text style={styles.notificationDate}>{formatInspectionDate(notification.created_at)}</Text>
                    {!!notification.inspectionId && <Text style={styles.notificationLink}>Abrir vistoria</Text>}
                  </View>
                </Pressable>
              ))}
            </ScrollView>
          )}
          <View style={styles.modalActions}>
            <Pressable style={styles.secondaryButton} onPress={onRefresh}>
              <Ionicons name="refresh-outline" size={18} color="#1f2a44" />
              <Text style={styles.secondaryText}>Atualizar</Text>
            </Pressable>
            <Pressable style={styles.secondaryButton} onPress={onClear} disabled={!notifications.length}>
              <Ionicons name="trash-outline" size={18} color="#1f2a44" />
              <Text style={styles.secondaryText}>Limpar</Text>
            </Pressable>
            <Pressable style={styles.primaryButton} onPress={onClose}>
              <Text style={styles.primaryText}>Fechar</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function NoticeModal({ visible, title, message, tone = 'info', onClose }) {
  const toneConfig = {
    success: { color: '#0f9f61', bg: '#e7f8ef', icon: 'checkmark-circle' },
    warning: { color: '#f59e0b', bg: '#fff7e6', icon: 'alert-circle' },
    danger: { color: '#ef4444', bg: '#fff1f2', icon: 'close-circle' },
    info: { color: '#147fe8', bg: '#eef6ff', icon: 'information-circle' },
  }[tone] || { color: '#147fe8', bg: '#eef6ff', icon: 'information-circle' };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.modalOverlay}>
        <View style={styles.noticeModal}>
          <View style={[styles.noticeIconWrap, { backgroundColor: toneConfig.bg }]}>
            <Ionicons name={toneConfig.icon} size={34} color={toneConfig.color} />
          </View>
          <Text style={styles.noticeTitle}>{title}</Text>
          <Text style={styles.noticeBody}>{message}</Text>
          <Pressable style={styles.noticeButton} onPress={onClose}>
            <Text style={styles.noticeButtonText}>Entendi</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

function MediaPreviewModal({ uri, onClose }) {
  return (
    <Modal visible={Boolean(uri)} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.mediaOverlay}>
        <Pressable style={styles.mediaCloseButton} onPress={onClose}>
          <Ionicons name="close" size={26} color="#fff" />
        </Pressable>
        {!!uri && (
          <Image
            source={{ uri }}
            style={styles.mediaPreviewImage}
            resizeMode="contain"
          />
        )}
      </View>
    </Modal>
  );
}

function FinishProgressModal({ visible, percent, message }) {
  const rounded = Math.round(percent || 0);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={() => {}}>
      <View style={styles.modalOverlay}>
        <View style={styles.finishModal}>
          <View style={styles.finishIcon}>
            <ActivityIndicator color="#fff" />
          </View>
          <Text style={styles.modalTitle}>Finalizando vistoria</Text>
          <Text style={styles.notificationBody}>{message || 'Preparando envio...'}</Text>
          <View style={styles.finishProgressTrack}>
            <View style={[styles.finishProgressFill, { width: `${rounded}%` }]} />
          </View>
          <Text style={styles.finishProgressText}>{rounded}%</Text>
        </View>
      </View>
    </Modal>
  );
}

function MandatoryUpdateModal({ visible, status, message, onRestart }) {
  const insets = useSafeAreaInsets();
  const ready = status === 'ready';
  const restarting = status === 'restarting';

  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={() => {}}>
      <View
        style={[
          styles.modalOverlay,
          styles.updateModalOverlay,
          {
            paddingTop: Math.max(18, insets.top + 12),
            paddingBottom: Math.max(18, insets.bottom + 12),
          },
        ]}
      >
        <View style={styles.updateModalCard}>
          <View style={styles.updateIcon}>
            <Ionicons name="cloud-download-outline" size={32} color="#fff" />
          </View>
          <Text style={styles.updateModalTitle}>Nova atualização disponível</Text>
          <Text style={styles.updateModalBody}>
            {message || 'Há uma nova versão disponível para continuar usando o app.'}
          </Text>
          {!ready && !restarting && (
            <View style={styles.updateLoadingRow}>
              <ActivityIndicator color="#0b74de" />
              <Text style={styles.updateStatusText}>Preparando atualização...</Text>
            </View>
          )}
          <Pressable
            style={[styles.primaryButton, styles.updateRestartButton, (!ready || restarting) && styles.disabledButton]}
            onPress={onRestart}
            disabled={!ready || restarting}
          >
            <Text style={styles.primaryText}>{restarting ? 'Reiniciando...' : 'Reiniciar agora'}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

function ProfileModal({ visible, user, profilePhoto, savingPhoto, onChangePhoto, onLogout, onClose }) {
  const [confirmLogout, setConfirmLogout] = useState(false);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.modalOverlay}>
        <View style={styles.profileModal}>
          <View style={styles.modalHeaderRow}>
            <Text style={styles.modalTitle}>Perfil</Text>
            <Pressable onPress={onClose}>
              <Ionicons name="close" size={24} color="#1f2a44" />
            </Pressable>
          </View>
          <View style={styles.profileModalCenter}>
            <Pressable style={styles.profilePhotoLarge} onPress={onChangePhoto}>
              {profilePhoto ? (
                <Image source={{ uri: profilePhoto }} style={styles.profilePhotoLargeImage} />
              ) : (
                <Ionicons name="person" size={44} color="#fff" />
              )}
            </Pressable>
            <Text style={styles.profileName}>{getUserName(user)}</Text>
            <Text style={styles.profileEmail}>{user?.email || ''}</Text>
            <Pressable
              style={[styles.profilePhotoAction, savingPhoto && styles.disabledButton]}
              onPress={onChangePhoto}
              disabled={savingPhoto}
            >
              <Ionicons name="camera-outline" size={18} color="#1f2a44" />
              <Text style={styles.secondaryText}>{savingPhoto ? 'Salvando...' : 'Alterar foto'}</Text>
            </Pressable>
          </View>
          {!confirmLogout ? (
            <Pressable style={styles.logoutButton} onPress={() => setConfirmLogout(true)}>
              <Text style={styles.dangerText}>Sair da conta</Text>
            </Pressable>
          ) : (
            <View style={styles.logoutConfirm}>
              <Text style={styles.notificationBody}>Deseja realmente sair?</Text>
              <View style={styles.modalActions}>
                <Pressable style={styles.secondaryButton} onPress={() => setConfirmLogout(false)}>
                  <Text style={styles.secondaryText}>Cancelar</Text>
                </Pressable>
                <Pressable style={styles.dangerButton} onPress={onLogout}>
                  <Text style={styles.dangerText}>Sair</Text>
                </Pressable>
              </View>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

function Progress({ step, total }) {
  return (
    <View style={styles.progressWrap}>
      <View style={styles.progressTrack}>
        <View style={[styles.progressFill, { width: `${(step / total) * 100}%` }]} />
      </View>
      <Text style={styles.progressText}>{step}/{total}</Text>
    </View>
  );
}

function Field({ label, value, onChangeText, multiline, keyboardType, autoCapitalize, maxLength, helper, error, editable = true, placeholder }) {
  return (
    <View style={styles.field}>
      <Text style={[styles.label, error && styles.labelError]}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        keyboardType={keyboardType}
        autoCapitalize={autoCapitalize}
        maxLength={maxLength}
        multiline={multiline}
        editable={editable}
        placeholder={placeholder || label}
        placeholderTextColor="#9aa7bb"
        style={[styles.inputLight, multiline && styles.textArea, !editable && styles.inputDisabled, error && styles.inputError]}
      />
      {!!error && <Text style={styles.fieldError}>{error}</Text>}
      {!!helper && <Text style={styles.helperText}>{helper}</Text>}
    </View>
  );
}

function PhotoButton({ label, code, value, onPick, minPhotos = 1, maxPhotos = 99, required = true }) {
  const photos = normalizePhotoList(value);
  const count = photos.length;
  const limit = Math.max(1, Number(maxPhotos) || 99);
  const minimum = Math.max(required ? 1 : 0, Number(minPhotos) || 0);
  const pending = required && count < minimum;

  async function handlePickedAsset(asset) {
    const optimizedAsset = await optimizePickedImage(asset);
    if (!optimizedAsset) return null;
    return {
      uri: optimizedAsset.uri,
      base64: optimizedAsset.base64,
      mimeType: optimizedAsset.mimeType || 'image/jpeg',
    };
  }

  function canAddPhoto() {
    if (count >= limit) {
      Alert.alert('Limite de fotos', `Esta evidência permite no máximo ${limit} foto(s).`);
      return false;
    }
    return true;
  }

  async function takePhoto() {
    if (!canAddPhoto()) return;
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('Câmera', 'Permita o acesso à câmera para registrar fotos.');
      return;
    }

    const result = await ImagePicker.launchCameraAsync({
      quality: 0.15,
      allowsEditing: false,
      base64: true,
    });
    if (!result.canceled) {
      const picked = await handlePickedAsset(result.assets[0]);
      if (picked) onPick(picked);
    }
  }

  return (
    <View style={[styles.photoEvidenceCard, pending && styles.photoMissing]}>
      <Pressable style={styles.photoEvidenceHeader} onPress={takePhoto}>
        {!!code && <Text style={styles.photoCode}>{code}</Text>}
        <View style={styles.rowText}>
          <Text style={styles.photoTitle}>{label}</Text>
          <Text style={pending ? styles.photoRequired : styles.photoOk}>
            {pending ? 'Pendente' : 'Enviada'} · {count} anexo(s){minimum ? ` · mínimo ${minimum}` : ''}{limit < 99 ? ` · máximo ${limit}` : ''}
          </Text>
        </View>
        <Ionicons name={count > 0 ? 'checkmark-circle' : 'camera-outline'} size={26} color={count > 0 ? '#15964d' : '#0b74de'} />
      </Pressable>

      {pending && <Text style={styles.photoHint}>Foto obrigatória pendente.</Text>}

      {photos.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.photoPreviewRow}>
          {photos.map((photo, index) => (
            <Image key={`${photo.uri || index}`} source={{ uri: photo.uri }} style={styles.photoPreviewThumb} />
          ))}
        </ScrollView>
      )}

      <View style={styles.photoActionsRow}>
        <Pressable style={styles.photoMiniButton} onPress={takePhoto}>
          <Ionicons name="camera-outline" size={16} color="#0b74de" />
          <Text style={styles.photoMiniText}>Tirar foto</Text>
        </Pressable>
      </View>
    </View>
  );
}

function InspectionItem({ item, photo, nonconformity, onPick, onNonconformityChange }) {
  const minPhotos = Math.max(1, Number(item.min_photos) || 1);
  const maxPhotos = Math.max(minPhotos, Number(item.max_photos) || minPhotos);
  return (
    <View style={styles.applicableBlock}>
      <PhotoButton
        label={item.label}
        code={item.code}
        value={photo}
        onPick={onPick}
        minPhotos={minPhotos}
        maxPhotos={maxPhotos}
        required={item.required !== false}
      />
      {item.show_conformity !== false && (
        <NonconformityControls
          value={nonconformity}
          onChange={onNonconformityChange}
          requireNote={item.require_nonconformity_note !== false}
        />
      )}
    </View>
  );
}

function ApplicablePhoto({ item, label, applicable, photo, onApplicableChange, onPick, nonconformity, onNonconformityChange }) {
  const minPhotos = Math.max(item?.requires_photo ? 1 : 0, Number(item?.min_photos) || 0);
  const maxPhotos = Math.max(minPhotos || 1, Number(item?.max_photos) || 1);
  const showPhoto = Boolean(item?.requires_photo || minPhotos > 0);
  const showObservation = Boolean(item?.allow_observation || item?.requires_observation);
  const note = nonconformity?.note || '';
  return (
    <View style={styles.applicableBlock}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.applicableRow}>
        <Pressable style={[styles.choiceButton, applicable && styles.choiceSelected]} onPress={() => onApplicableChange(true)}>
          <Text style={[styles.choiceText, applicable && styles.choiceTextSelected]}>Aplicável</Text>
        </Pressable>
        <Pressable style={[styles.choiceButton, !applicable && styles.choiceSelected]} onPress={() => onApplicableChange(false)}>
          <Text style={[styles.choiceText, !applicable && styles.choiceTextSelected]}>N/A</Text>
        </Pressable>
      </View>
      {applicable && (
        <>
          {showPhoto && (
            <PhotoButton
              label={label}
              value={photo}
              onPick={onPick}
              minPhotos={minPhotos}
              maxPhotos={maxPhotos}
              required={minPhotos > 0}
            />
          )}
          {showObservation && (
            <Field
              label="Observação"
              value={note}
              onChangeText={(text) => onNonconformityChange({ note: text })}
              multiline
            />
          )}
        </>
      )}
    </View>
  );
}

function NonconformityControls({ value, onChange, requireNote = true }) {
  const current = value || { answer: 'conforme', note: '', photos: [] };
  const isNonconforming = current.answer === 'nao_conforme';

  return (
    <View style={styles.nonconformityBlock}>
      <Text style={styles.label}>Resposta</Text>
      <View style={styles.applicableRow}>
        <Pressable style={[styles.choiceButton, !isNonconforming && styles.choiceSelected]} onPress={() => onChange({ answer: 'conforme', note: '', photos: [] })}>
          <Text style={[styles.choiceText, !isNonconforming && styles.choiceTextSelected]}>Conforme</Text>
        </Pressable>
        <Pressable style={[styles.choiceButton, isNonconforming && styles.dangerChoice]} onPress={() => onChange({ answer: 'nao_conforme' })}>
          <Text style={[styles.choiceText, isNonconforming && styles.choiceTextSelected]}>Não conforme</Text>
        </Pressable>
      </View>
      {isNonconforming && requireNote && (
        <View style={styles.nonconformityNoteBlock}>
          <Field
            label="Descreva a não conformidade"
            value={current.note}
            onChangeText={(text) => onChange({ note: text })}
            multiline
          />
          <Text style={styles.helperText}>A foto principal deste item já será usada como evidência.</Text>
        </View>
      )}
    </View>
  );
}

function SignaturePad({ value, onChange, label = 'Assinatura do Vistoriador', helper = 'Obrigatório para finalizar a vistoria.' }) {
  const currentPath = useRef([]);
  const [drawingPath, setDrawingPath] = useState([]);
  const [boxSize, setBoxSize] = useState({ width: 320, height: 150 });

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (event) => {
          const point = getTouchPoint(event, boxSize);
          currentPath.current = [point];
          setDrawingPath([point]);
        },
        onPanResponderMove: (event) => {
          const point = getTouchPoint(event, boxSize);
          currentPath.current = [...currentPath.current, point];
          setDrawingPath(currentPath.current);
        },
        onPanResponderRelease: () => {
          if (currentPath.current.length > 1) {
            onChange([...value, currentPath.current]);
          }
          currentPath.current = [];
          setDrawingPath([]);
        },
        onPanResponderTerminate: () => {
          currentPath.current = [];
          setDrawingPath([]);
        },
      }),
    [boxSize, onChange, value],
  );

  const paths = drawingPath.length ? [...value, drawingPath] : value;

  return (
    <View style={styles.signatureBlock}>
      <View style={styles.signatureHeader}>
        <Text style={styles.label}>{label}</Text>
        <Pressable onPress={() => onChange([])}>
          <Text style={styles.clearSignature}>Limpar</Text>
        </Pressable>
      </View>
      <View
        style={styles.signatureBox}
        onLayout={(event) => setBoxSize(event.nativeEvent.layout)}
        {...panResponder.panHandlers}
      >
        <Svg width="100%" height="100%" viewBox="0 0 320 150">
          {paths.map((path, index) => (
            <Polyline
              key={`${index}-${path.length}`}
              points={path.map((point) => `${point.x},${point.y}`).join(' ')}
              fill="none"
              stroke="#1f2a44"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}
        </Svg>
        {!paths.length && (
          <View style={[styles.signaturePlaceholder, styles.noPointerEvents]}>
            <Text style={styles.signaturePlaceholderText}>Assine aqui com o dedo ou caneta touch</Text>
          </View>
        )}
      </View>
      {!!helper && <Text style={styles.helperText}>{helper}</Text>}
    </View>
  );
}

function getTouchPoint(event, boxSize) {
  const { locationX, locationY } = event.nativeEvent;
  return {
    x: Math.max(0, Math.min(320, (locationX / Math.max(boxSize.width, 1)) * 320)),
    y: Math.max(0, Math.min(150, (locationY / Math.max(boxSize.height, 1)) * 150)),
  };
}

function getUserName(user) {
  if (!user) return 'Usuário';
  return user.profile?.full_name || user.user_metadata?.name || user.name || user.email?.split('@')[0] || 'Usuário';
}

function getFirstName(user) {
  return getUserName(user).split(' ')[0] || 'Usuário';
}

function statusTone(status) {
  if (status === 'pending_upload') {
    return { background: '#5f6f86', soft: '#edf2f7', text: '#4d5d75', icon: 'cloud-upload-outline' };
  }
  if (status === 'approved') {
    return { background: '#15964d', soft: '#e7f8ee', text: '#128144', icon: 'checkmark-circle-outline' };
  }
  if (status === 'rejected') {
    return { background: '#d43f54', soft: '#fff0f2', text: '#c62842', icon: 'close-circle-outline' };
  }
  return { background: '#f6a800', soft: '#fff7df', text: '#a66b00', icon: 'time-outline' };
}

function photosForLabel(photos, label) {
  return (photos || []).filter((photo) => {
    const photoLabel = String(photo.label || '');
    return photoLabel === label || photoLabel === `${label} - Não conformidade` || photoLabel === `${label} - Nao conformidade`;
  });
}

function cleanObservation(value) {
  return String(value || '')
    .replace(/^Motivo da reprovação:\s*/i, 'Motivo da reprovação: ')
    .replace(/^Motivo da reprova..o:\s*/i, 'Motivo da reprovação: ')
    .trim();
}

function formatInspectionDate(value) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatShortDate(value) {
  if (!value) return '-';
  const source = String(value);
  const date = source.includes('T') ? new Date(source) : new Date(`${source}T00:00:00`);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
  });
}

function formatScheduleDate(value) {
  if (!value) return 'Selecionar';
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return 'Selecionar';
  return date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function weekdayLabel(value) {
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '');
}

function monthLabel(value) {
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '');
}

function mobileStatusLabel(status) {
  if (status === 'pending_upload') return 'Pendente de envio';
  if (status === 'rejected') return 'Reprovada';
  if (status === 'approved') return 'Aprovada';
  if (status === 'completed') return 'Aguardando aprovação';
  return 'Aguardando aprovação';
}

function driverInspectionStatusLabel(status) {
  if (status === 'pending_upload') return 'Pendente';
  if (status === 'rejected') return 'Reprovada';
  if (status === 'approved') return 'Aprovada';
  if (status === 'completed') return 'Em análise';
  return 'Em análise';
}

function driverScheduleStatusLabel(status) {
  if (status === 'completed') return 'Finalizada';
  if (status === 'assigned') return 'Em análise';
  if (status === 'cancelled') return 'Reprovada';
  return 'Pendente';
}

function scheduleStatusLabel(status) {
  if (status === 'assigned') return 'Direcionada';
  if (status === 'completed') return 'Realizada';
  if (status === 'cancelled') return 'Cancelada';
  return 'Em aberto';
}

const styles = StyleSheet.create({
  shell: { flex: 1, backgroundColor: '#f3f6fb', overflow: 'hidden' },
  loginShell: { backgroundColor: '#041f3a' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  login: {
    flex: 1,
    backgroundColor: '#041f3a',
  },
  loginScrollView: { flex: 1, backgroundColor: '#041f3a' },
  loginScroll: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 22 },
  loginCenter: { width: '100%', maxWidth: 430, alignSelf: 'center' },
  brandIcon: { alignSelf: 'center', position: 'relative', marginBottom: 14 },
  brandCheck: {
    position: 'absolute',
    right: -12,
    bottom: -4,
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 3,
    borderColor: '#fff',
    backgroundColor: '#0b74de',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTitle: { color: '#fff', fontSize: 30, fontWeight: '900', textAlign: 'center' },
  brandSubtitle: { color: '#1687ff', fontSize: 15, fontWeight: '900', textAlign: 'center', marginTop: 4 },
  loginCopy: { color: '#d7e6f6', fontSize: 16, textAlign: 'center', marginTop: 24, marginBottom: 22, lineHeight: 22 },
  loginCard: { gap: 14 },
  input: {
    height: 52,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.32)',
    paddingHorizontal: 14,
    color: '#fff',
    backgroundColor: 'rgba(0,0,0,0.2)',
  },
  emailReview: { borderRadius: 8, borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)', padding: 12, backgroundColor: 'rgba(255,255,255,0.08)' },
  emailReviewLabel: { color: '#9fb7d0', fontSize: 12, fontWeight: '800' },
  emailReviewValue: { color: '#fff', fontSize: 15, fontWeight: '900', marginTop: 4 },
  loginTextButton: { minHeight: 42, alignItems: 'center', justifyContent: 'center' },
  loginTextButtonText: { color: '#d7e6f6', fontSize: 14, fontWeight: '900', textAlign: 'center' },
  loginMessage: { color: '#fff', fontSize: 13, fontWeight: '800', lineHeight: 18, textAlign: 'center', paddingHorizontal: 6 },
  screen: { flex: 1, backgroundColor: '#f3f6fb' },
  header: { minHeight: 104, backgroundColor: '#041f3a', paddingHorizontal: 16, paddingBottom: 14 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 },
  iconButton: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerIconButton: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center', position: 'relative' },
  notificationBadge: {
    position: 'absolute',
    top: 2,
    right: 1,
    minWidth: 17,
    height: 17,
    borderRadius: 9,
    backgroundColor: '#ff5d75',
    color: '#fff',
    fontSize: 10,
    fontWeight: '900',
    textAlign: 'center',
    overflow: 'hidden',
  },
  profileButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  profileButtonImage: { width: 40, height: 40 },
  headerTextWrap: { flex: 1, minWidth: 0 },
  headerTitle: { color: '#fff', fontSize: 21, fontWeight: '900', lineHeight: 25 },
  headerSubtitle: { color: '#bfd2e7', fontSize: 14, fontWeight: '700', marginTop: 4 },
  content: { padding: 16, paddingBottom: 132 },
  homeContent: { paddingHorizontal: 14, paddingTop: 14, gap: 12 },
  homeActions: { gap: 10 },
  homeActionCard: { minHeight: 82, borderRadius: 10, backgroundColor: '#fff', borderWidth: 1, borderColor: '#e1e8f2', padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 },
  homeActionIcon: { width: 48, height: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  homeActionTitle: { color: '#1f2a44', fontSize: 17, fontWeight: '900' },
  homeActionSubtitle: { color: '#617086', fontSize: 12, fontWeight: '700', marginTop: 3 },
  compactCard: { borderRadius: 10, backgroundColor: '#fff', borderWidth: 1, borderColor: '#e1e8f2', padding: 14, gap: 8 },
  compactEmpty: { color: '#7b8798', fontSize: 13, fontWeight: '800', paddingVertical: 10 },
  compactRow: { minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 10, borderTopWidth: 1, borderTopColor: '#edf1f6', paddingTop: 9 },
  compactRowIcon: { width: 34, height: 34, borderRadius: 8, backgroundColor: '#eaf3ff', alignItems: 'center', justifyContent: 'center' },
  compactRowTitle: { color: '#1f2a44', fontSize: 14, fontWeight: '900' },
  compactRowSub: { color: '#617086', fontSize: 12, fontWeight: '700', marginTop: 2 },
  compactStatus: { maxWidth: 96, color: '#0a4e96', backgroundColor: '#e7f2ff', overflow: 'hidden', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 4, fontSize: 11, fontWeight: '900', textAlign: 'center' },
  smallIconButton: { width: 34, height: 34, borderRadius: 8, backgroundColor: '#eef6ff', alignItems: 'center', justifyContent: 'center' },
  adminNoticeCard: { borderRadius: 10, backgroundColor: '#fff', borderWidth: 1, borderColor: '#e1e8f2', padding: 22, alignItems: 'center', gap: 14 },
  driverNoticeWrap: { flex: 1, justifyContent: 'center' },
  driverNoticeCard: { borderRadius: 12, backgroundColor: '#fff', borderWidth: 1, borderColor: '#e2e9f3', padding: 22, alignItems: 'center', gap: 14 },
  driverNoticeIcon: { width: 68, height: 68, borderRadius: 34, backgroundColor: '#e7f2ff', alignItems: 'center', justifyContent: 'center' },
  driverNoticeTitle: { color: '#1f2a44', fontSize: 22, fontWeight: '900', textAlign: 'center' },
  driverNoticeText: { color: '#617086', fontSize: 15, fontWeight: '700', lineHeight: 22, textAlign: 'center' },
  driverNoticeButton: { flex: 0, width: '100%', flexDirection: 'row', gap: 8 },
  driverHero: { minHeight: 82, borderRadius: 10, backgroundColor: '#041f3a', padding: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  driverHeroTitle: { color: '#fff', fontSize: 22, fontWeight: '900' },
  driverHeroText: { color: '#bfd2e7', fontSize: 13, fontWeight: '700', marginTop: 4 },
  iconButtonLight: { width: 44, height: 44, borderRadius: 8, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  driverActionGrid: { gap: 10 },
  driverActionCard: { minHeight: 76, borderRadius: 10, backgroundColor: '#fff', borderWidth: 1, borderColor: '#e1e8f2', padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 },
  driverActionIcon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  driverActionTitle: { color: '#1f2a44', fontSize: 17, fontWeight: '900' },
  driverActionText: { color: '#617086', fontSize: 12, fontWeight: '700', marginTop: 3 },
  driverBottomMenu: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', gap: 10, paddingHorizontal: 14, paddingTop: 10, backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: '#dbe3ef' },
  driverBottomButton: { flex: 1, minHeight: 52, borderRadius: 8, borderWidth: 1, borderColor: '#cfe0f4', backgroundColor: '#f8fbff', alignItems: 'center', justifyContent: 'center', gap: 4 },
  driverBottomText: { color: '#0b2742', fontSize: 12, fontWeight: '900', textAlign: 'center' },
  inputLabel: { color: '#1f2a44', fontSize: 13, fontWeight: '900', marginBottom: 6 },
  scheduleFields: { gap: 14 },
  scheduleField: { gap: 0 },
  formInput: { minHeight: 52, borderRadius: 8, borderWidth: 1, borderColor: '#dbe3ef', paddingHorizontal: 12, color: '#1f2a44', backgroundColor: '#fff', fontWeight: '800' },
  formGrid: { flexDirection: 'row', gap: 10 },
  formGridItem: { flex: 1 },
  pickerInput: { minHeight: 52, borderRadius: 8, borderWidth: 1, borderColor: '#dbe3ef', paddingHorizontal: 12, backgroundColor: '#fff', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  pickerInputText: { color: '#1f2a44', fontSize: 14, fontWeight: '900' },
  mobileSelect: { gap: 8 },
  typeOption: { minHeight: 44, borderRadius: 8, borderWidth: 1, borderColor: '#dbe3ef', backgroundColor: '#fff', paddingHorizontal: 12, justifyContent: 'center' },
  typeOptionActive: { borderColor: '#0b74de', backgroundColor: '#e7f2ff' },
  typeOptionText: { color: '#1f2a44', fontSize: 14, fontWeight: '900' },
  typeOptionTextActive: { color: '#0a4e96' },
  summaryRow: { flexDirection: 'row', gap: 10, marginTop: 0, marginBottom: 12 },
  summaryCard: {
    flex: 1,
    minHeight: 82,
    borderRadius: 10,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#e1e8f2',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 10,
    paddingHorizontal: 12,
  },
  summaryIcon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  summaryValue: { fontSize: 24, fontWeight: '900', lineHeight: 27 },
  summaryLabel: { color: '#66758c', fontSize: 12, fontWeight: '800' },
  card: {
    borderRadius: 10,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#e1e8f2',
    padding: 16,
    gap: 14,
  },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  cardTitle: { color: '#1f2a44', fontSize: 18, fontWeight: '900' },
  cardHint: { color: '#7b8798', fontSize: 11, fontWeight: '700', marginTop: 4 },
  refreshButton: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: '#eef6ff' },
  muted: { color: '#6b7890', fontWeight: '700' },
  emptyHome: { minHeight: 160, alignItems: 'center', justifyContent: 'center', gap: 8, borderTopWidth: 1, borderTopColor: '#edf1f6' },
  emptyIcon: { width: 58, height: 58, borderRadius: 29, alignItems: 'center', justifyContent: 'center', backgroundColor: '#eaf3ff' },
  emptyTitle: { color: '#1f2a44', fontSize: 16, fontWeight: '900', textAlign: 'center' },
  emptyText: { color: '#66758c', fontSize: 13, fontWeight: '700', textAlign: 'center' },
  inspectionRow: { minHeight: 86, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderTopWidth: 1, borderTopColor: '#edf1f6' },
  rowPressed: { opacity: 0.7 },
  roundIcon: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#0b74de', alignItems: 'center', justifyContent: 'center' },
  rowText: { flex: 1, minWidth: 0 },
  rowTitle: { color: '#1f2a44', fontSize: 16, fontWeight: '900' },
  rowSub: { color: '#617086', fontSize: 13, fontWeight: '700', marginTop: 3 },
  badge: { alignSelf: 'flex-start', paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999, marginTop: 7 },
  badgeText: { fontSize: 11, fontWeight: '900' },
  detailTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  detailGrid: { flexDirection: 'row', gap: 10 },
  infoPill: { flex: 1, minHeight: 58, borderRadius: 8, backgroundColor: '#f5f8fc', borderWidth: 1, borderColor: '#e4ebf4', padding: 10, justifyContent: 'center' },
  infoLabel: { color: '#7b8798', fontSize: 11, fontWeight: '800' },
  infoValue: { color: '#1f2a44', fontSize: 13, fontWeight: '900', marginTop: 3 },
  detailBlock: { gap: 6, borderTopWidth: 1, borderTopColor: '#edf1f6', paddingTop: 12 },
  detailText: { color: '#617086', fontSize: 13, fontWeight: '700', lineHeight: 19 },
  detailItem: { flexDirection: 'row', gap: 10, paddingVertical: 11, borderTopWidth: 1, borderTopColor: '#edf1f6' },
  detailItemTitle: { color: '#1f2a44', fontSize: 14, fontWeight: '900' },
  detailItemStatus: { fontSize: 12, fontWeight: '900', marginTop: 2 },
  detailPhotoText: { color: '#7b8798', fontSize: 12, fontWeight: '800', marginTop: 4 },
  detailPhotoStrip: { flexDirection: 'row', gap: 8, marginTop: 8 },
  detailPhotoThumb: { width: 54, height: 54, borderRadius: 8, backgroundColor: '#e8eef6' },
  signaturePreview: { height: 150, borderRadius: 8, borderWidth: 1, borderColor: '#dbe3ef', backgroundColor: '#fff', overflow: 'hidden' },
  signatureCaption: { color: '#1f2a44', fontSize: 11, fontWeight: '900', textAlign: 'center', marginTop: -5 },
  footerActions: { position: 'absolute', left: 16, right: 16, bottom: 18, gap: 10, backgroundColor: '#f3f6fb' },
  actionRow: { position: 'absolute', left: 16, right: 16, bottom: 18, flexDirection: 'row', gap: 12, backgroundColor: '#f3f6fb' },
  checklistActionRow: { flexDirection: 'row', gap: 12, marginTop: 2 },
  primaryButton: {
    minHeight: 52,
    borderRadius: 8,
    backgroundColor: '#0b74de',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 8,
    flex: 1,
  },
  fullWidthButton: { flex: 0, width: '100%' },
  primaryText: { color: '#fff', fontWeight: '900', fontSize: 16 },
  disabledButton: { opacity: 0.65 },
  secondaryButton: { minHeight: 52, borderRadius: 8, borderWidth: 1, borderColor: '#d7e0eb', backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 7, flex: 1 },
  secondaryText: { color: '#1f2a44', fontWeight: '900' },
  dangerButton: { minHeight: 52, borderRadius: 8, borderWidth: 1, borderColor: '#ffc7d0', backgroundColor: '#fff5f7', alignItems: 'center', justifyContent: 'center', flex: 1 },
  dangerText: { color: '#c62842', fontWeight: '900' },
  modalOverlay: { flex: 1, padding: 18, backgroundColor: 'rgba(6, 31, 58, 0.45)', alignItems: 'center', justifyContent: 'center' },
  appModal: { width: '100%', maxHeight: '82%', borderRadius: 12, backgroundColor: '#fff', padding: 18, gap: 16 },
  noticeModal: { width: '100%', maxWidth: 420, borderRadius: 14, backgroundColor: '#fff', padding: 20, gap: 12, alignItems: 'center' },
  noticeIconWrap: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
  noticeTitle: { color: '#1f2a44', fontSize: 22, fontWeight: '900', textAlign: 'center' },
  noticeBody: { color: '#617086', fontSize: 15, fontWeight: '700', lineHeight: 22, textAlign: 'center' },
  noticeButton: { marginTop: 6, width: '100%', minHeight: 54, borderRadius: 10, backgroundColor: '#147fe8', alignItems: 'center', justifyContent: 'center' },
  noticeButtonText: { color: '#fff', fontSize: 17, fontWeight: '900' },
  finishModal: { width: '100%', maxWidth: 430, borderRadius: 12, backgroundColor: '#fff', padding: 18, gap: 14 },
  finishIcon: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#0b74de', alignItems: 'center', justifyContent: 'center', alignSelf: 'center' },
  finishProgressTrack: { height: 8, borderRadius: 999, backgroundColor: '#dce4ef', overflow: 'hidden' },
  finishProgressFill: { height: 8, borderRadius: 999, backgroundColor: '#0b74de' },
  finishProgressText: { color: '#1f2a44', fontSize: 16, fontWeight: '900', textAlign: 'center' },
  updateModalOverlay: { justifyContent: 'center' },
  updateModalCard: { width: '100%', maxWidth: 430, maxHeight: '92%', borderRadius: 14, backgroundColor: '#fff', paddingHorizontal: 18, paddingTop: 24, paddingBottom: 18, gap: 14 },
  profileModal: { width: '100%', maxHeight: '88%', borderRadius: 12, backgroundColor: '#fff', padding: 18, gap: 18 },
  modalHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  modalTitle: { color: '#1f2a44', fontSize: 22, fontWeight: '900' },
  updateIcon: { width: 58, height: 58, borderRadius: 29, backgroundColor: '#0b74de', alignItems: 'center', justifyContent: 'center', alignSelf: 'center' },
  updateModalTitle: { color: '#1f2a44', fontSize: 22, fontWeight: '900', lineHeight: 28 },
  updateModalBody: { color: '#617086', fontSize: 14, fontWeight: '700', lineHeight: 20 },
  updateLoadingRow: { minHeight: 32, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  updateStatusText: { color: '#617086', fontSize: 12, fontWeight: '800' },
  updateRestartButton: { flex: 0, width: '100%', minHeight: 54, flexGrow: 0, flexShrink: 0, flexBasis: 'auto' },
  notificationTitleWrap: { flex: 1, minWidth: 0 },
  notificationSummary: { color: '#7b8798', fontSize: 12, fontWeight: '800', marginTop: 3 },
  notificationEmptyBox: { minHeight: 160, alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1, borderColor: '#edf1f6', borderRadius: 10, backgroundColor: '#f8fbff', padding: 16 },
  notificationList: { maxHeight: 360 },
  notificationItem: { minHeight: 82, flexDirection: 'row', gap: 11, paddingVertical: 12, borderTopWidth: 1, borderTopColor: '#edf1f6' },
  notificationIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: '#eaf3ff', alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  notificationTextWrap: { flex: 1, minWidth: 0, gap: 3 },
  notificationTitle: { color: '#1f2a44', fontSize: 15, fontWeight: '900' },
  notificationBody: { color: '#617086', fontSize: 13, fontWeight: '700', lineHeight: 18 },
  notificationDate: { color: '#9aa7bb', fontSize: 11, fontWeight: '800' },
  notificationLink: { color: '#0b74de', fontSize: 12, fontWeight: '900', marginTop: 4 },
  mediaOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', alignItems: 'center', justifyContent: 'center' },
  mediaCloseButton: { position: 'absolute', top: 42, right: 18, zIndex: 2, width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.16)' },
  mediaPreviewImage: { width: '100%', height: '82%' },
  modalActions: { flexDirection: 'row', gap: 10 },
  pickerModal: { width: '100%', maxWidth: 430, maxHeight: '82%', borderRadius: 12, backgroundColor: '#fff', padding: 16, gap: 14 },
  datePickerModal: { width: '100%', maxWidth: 430, maxHeight: '78%', borderRadius: 12, backgroundColor: '#fff', padding: 14, gap: 12 },
  dateScroll: { flexShrink: 1 },
  dateGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, paddingBottom: 2 },
  dateOption: { width: '18%', minHeight: 58, borderRadius: 8, borderWidth: 1, borderColor: '#dbe3ef', backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', paddingVertical: 4 },
  dateOptionSelected: { backgroundColor: '#0b74de', borderColor: '#0b74de' },
  dateWeekday: { color: '#7b8798', fontSize: 10, fontWeight: '900', textTransform: 'uppercase' },
  dateDay: { color: '#1f2a44', fontSize: 16, fontWeight: '900', marginTop: 1 },
  dateMonth: { color: '#617086', fontSize: 10, fontWeight: '800', textTransform: 'uppercase' },
  dateOptionTextSelected: { color: '#fff' },
  timeList: { maxHeight: 360 },
  timeListContent: { gap: 8 },
  timeOption: { minHeight: 48, borderRadius: 8, borderWidth: 1, borderColor: '#dbe3ef', backgroundColor: '#fff', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  timeOptionSelected: { backgroundColor: '#0b74de', borderColor: '#0b74de' },
  timeOptionText: { color: '#1f2a44', fontSize: 16, fontWeight: '900' },
  timeOptionTextSelected: { color: '#fff' },
  profileModalCenter: { alignItems: 'center', gap: 10, paddingBottom: 2 },
  profilePhotoLarge: { width: 82, height: 82, borderRadius: 41, backgroundColor: '#0b74de', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  profilePhotoLargeImage: { width: 82, height: 82 },
  profileName: { color: '#1f2a44', fontSize: 20, fontWeight: '900', textAlign: 'center' },
  profileEmail: { color: '#617086', fontSize: 13, fontWeight: '700', textAlign: 'center' },
  profilePhotoAction: { minHeight: 42, paddingHorizontal: 16, borderRadius: 8, borderWidth: 1, borderColor: '#d7e0eb', backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8 },
  logoutButton: { minHeight: 52, borderRadius: 8, borderWidth: 1, borderColor: '#ffc7d0', backgroundColor: '#fff5f7', alignItems: 'center', justifyContent: 'center' },
  logoutConfirm: { gap: 12 },
  outlineDarkButton: { minHeight: 52, borderRadius: 8, borderWidth: 1, borderColor: 'rgba(255,255,255,0.65)', alignItems: 'center', justifyContent: 'center' },
  outlineDarkText: { color: '#fff', fontWeight: '900' },
  progressWrap: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 0, marginBottom: 10 },
  progressTrack: { flex: 1, height: 6, borderRadius: 99, backgroundColor: '#dce4ef', overflow: 'hidden' },
  progressFill: { height: 6, backgroundColor: '#0b74de' },
  progressText: { color: '#1f2a44', fontWeight: '900' },
  field: { gap: 7 },
  label: { color: '#4d5d75', fontSize: 13, fontWeight: '900' },
  labelError: { color: '#d3223a' },
  helperText: { color: '#7b8798', fontSize: 11, fontWeight: '700', marginTop: -2 },
  inputLight: { minHeight: 48, borderRadius: 8, borderWidth: 1, borderColor: '#dbe3ef', paddingHorizontal: 12, color: '#1f2a44', backgroundColor: '#fff' },
  inputDisabled: { backgroundColor: '#eef3f8', color: '#617086' },
  inputError: { borderColor: '#d3223a', backgroundColor: '#fff8f9' },
  fieldError: { color: '#d3223a', fontSize: 12, fontWeight: '900', marginTop: -3 },
  textArea: { minHeight: 96, paddingTop: 12, textAlignVertical: 'top' },
  photoButton: { minHeight: 64, borderRadius: 8, borderWidth: 1, borderColor: '#dbe3ef', padding: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  photoDone: { backgroundColor: '#f0fdf5', borderColor: '#bce8ca' },
  photoEvidenceCard: { borderRadius: 8, borderWidth: 1, borderColor: '#dbe3ef', backgroundColor: '#fff', padding: 12, gap: 10 },
  photoMissing: { borderColor: '#f5a8b5', backgroundColor: '#fff8f9' },
  photoEvidenceHeader: { minHeight: 42, flexDirection: 'row', alignItems: 'center', gap: 10 },
  photoCode: { minWidth: 48, color: '#0b74de', fontSize: 12, fontWeight: '900' },
  photoTitle: { color: '#4d5d75', fontWeight: '900' },
  photoRequired: { color: '#f05a5a', fontWeight: '800', marginTop: 3 },
  photoOk: { color: '#15964d', fontWeight: '800', marginTop: 3 },
  photoHint: { color: '#d3223a', fontSize: 12, fontWeight: '900' },
  photoPreviewRow: { gap: 8, paddingVertical: 2 },
  photoPreviewThumb: { width: 72, height: 72, borderRadius: 8, backgroundColor: '#eef3f8' },
  photoActionsRow: { flexDirection: 'row', gap: 8 },
  photoMiniButton: { flex: 1, minHeight: 38, borderRadius: 8, borderWidth: 1, borderColor: '#cfe0f4', backgroundColor: '#f8fbff', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  photoMiniText: { color: '#0b74de', fontSize: 12, fontWeight: '900' },
  applicableBlock: { gap: 8 },
  nonconformityBlock: { gap: 8, paddingTop: 6 },
  nonconformityNoteBlock: { gap: 6 },
  applicableRow: { flexDirection: 'row', gap: 8 },
  choiceButton: {
    flex: 1,
    minHeight: 38,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#dbe3ef',
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  choiceSelected: { backgroundColor: '#0b74de', borderColor: '#0b74de' },
  dangerChoice: { backgroundColor: '#ff5d75', borderColor: '#ff5d75' },
  choiceText: { color: '#53637b', fontSize: 12, fontWeight: '900' },
  choiceTextSelected: { color: '#fff' },
  signatureBlock: { gap: 8 },
  signatureHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  clearSignature: { color: '#0b74de', fontSize: 13, fontWeight: '900' },
  signatureBox: {
    height: 150,
    borderRadius: 8,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#c9d5e5',
    backgroundColor: '#fff',
    overflow: 'hidden',
  },
  signaturePlaceholder: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  noPointerEvents: { pointerEvents: 'none' },
  signaturePlaceholderText: { color: '#8b98aa', fontSize: 13, fontWeight: '800' },
});


