import logger from '@/utils/logger';

export async function showDesktopNotification(options: NotificationOptions) {
    if (typeof Notification === 'undefined') return;
    try {
        const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
        if (permission === 'granted') new Notification('ComfyGrid', options);
    } catch (error) {
        logger.warn('Failed to show desktop notification', error);
    }
}
