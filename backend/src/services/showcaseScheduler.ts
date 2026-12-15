import cron from 'node-cron';
import nodemailer from 'nodemailer';
import crypto from 'crypto';
import { query } from '../db';

export const SALES_CONTACTS = [
  { name: 'VS FASHION Sales Desk', phone: '+918796443844', rawPhone: '8796443844' },
  // Temporarily paused due to WhatsApp service issue (will resume later):
  // { name: 'VS FASHION Sales Desk 1', phone: '+918796333844', rawPhone: '8796333844' },
  // { name: 'VS FASHION Sales Desk 2', phone: '+918796893844', rawPhone: '8796893844' },
];

export const CALL_CONTACTS = [
  {
    name: 'Important Old Number (Call, WhatsApp & Telegram)',
    phone: '+919718503340',
    rawPhone: '9718503340',
    timing: 'Call, WhatsApp & Telegram (24x7 Helpdesk for any help)',
    note: 'Important Old Registered Number — Available on Call, WhatsApp & Telegram for any help',
    telegram: 'https://t.me/+919718503340',
    isPrimary: true,
    isOldNumber: true
  }
];

export const CALL_CONTACT = CALL_CONTACTS[0];

export const COMMUNITY_LINK = 'https://chat.whatsapp.com/ExHwDAh5AuRGpY5WkHGSpl';

export const BRAND_DETAILS = {
  company: 'VS FASHION',
  brand: 'DESUKA',
  address: 'IX/6362, Netaji Gali, Gandhi Nagar, Delhi — 110031',
  gstNumber: '07AKCPJ2754N1ZX',
  email: 'wholesale@desukafashion.com',
  website: 'https://www.desukafashion.com',
  telegram: 'https://t.me/+919718503340',
  instagram: 'https://instagram.com/desukab2b',
  facebook: 'https://facebook.com/desukab2b',
  youtube: 'https://youtube.com/@DesukaByVSFashion',
  googleMaps: 'https://share.google/8egrK2LC6jGeJjAVa',
  googleSearchTitle: 'VS Fashion DESUKA / VS Fashion Gandhi Nagar Delhi',
  verifiedOn: ['IndiaMart', 'JustDial', 'TradeIndia'],
  hours: '10 AM – 7 PM | Daily — Except Monday',
};

// Generates a new 24-hour showcase link
export async function generateShowcaseLink(userId?: number, customItemIds?: number[], cardWhatsappPhone?: string | null): Promise<{ token: string; expires_at: Date; count: number; card_whatsapp_phone: string | null }> {
  let itemIds: number[] = customItemIds || [];

  if (!itemIds || itemIds.length === 0) {
    // Select all items flagged for showcase
    const showcaseItems = await query(
      `SELECT id FROM items WHERE is_in_showcase = TRUE ORDER BY id ASC`
    );
    itemIds = showcaseItems.rows.map(r => r.id);

    // If no items flagged, fallback to top 24 active in-stock designs
    if (itemIds.length === 0) {
      const fallbackItems = await query(
        `SELECT i.id FROM items i 
         JOIN stock s ON s.item_id = i.id 
         WHERE s.is_available = TRUE AND s.sets_count > 0 
         ORDER BY i.created_at DESC LIMIT 24`
      );
      itemIds = fallbackItems.rows.map(r => r.id);
    }
  }

  // Sanitize optional product card direct WhatsApp phone
  const cleanCardPhone = cardWhatsappPhone ? cardWhatsappPhone.replace(/\D/g, '') : '';
  const finalCardPhone = cleanCardPhone.length >= 10 ? cleanCardPhone.slice(-10) : null;

  // Generate unique 16-char random token with sk_ prefix
  const token = 'sk_' + crypto.randomBytes(8).toString('hex');
  const expiresAt = new Date(Date.now() + 36 * 60 * 60 * 1000);

  await query(
    `INSERT INTO showcase_links (token, item_ids, expires_at, created_by, card_whatsapp_phone)
     VALUES ($1, $2, $3, $4, $5)`,
    [token, itemIds, expiresAt, userId || null, finalCardPhone]
  );

  // Automatically purge links older than 1 month (30 days) to keep backend DB clean & high-performing
  purgeExpiredShowcaseLinks().catch(() => {});

  console.log(`[Showcase] Generated fresh 36h showcase link: token=${token}, items=${itemIds.length}, cardPhone=${finalCardPhone || 'auto'}, expires=${expiresAt.toISOString()}`);
  return { token, expires_at: expiresAt, count: itemIds.length, card_whatsapp_phone: finalCardPhone };
}

// Automatically purges expired showcase links older than 1 month (30 days) from the database
export async function purgeExpiredShowcaseLinks(): Promise<number> {
  try {
    const res = await query(
      `DELETE FROM showcase_links WHERE created_at < NOW() - INTERVAL '30 days'`
    );
    const count = (res as any).rowCount || 0;
    if (count > 0) {
      console.log(`[Showcase Cleanup] Successfully purged ${count} expired showcase links older than 1 month (30 days).`);
    }
    return count;
  } catch (err) {
    console.error('[Showcase Cleanup] Error purging expired links:', err);
    return 0;
  }
}

// Sends showcase email to sales team
export async function sendShowcaseEmail(token: string, targetEmail?: string): Promise<{ success: boolean; message: string }> {
  try {
    // Retrieve settings
    const settingsRes = await query('SELECT key, value FROM showcase_settings');
    const settings: Record<string, string> = {};
    settingsRes.rows.forEach(r => { settings[r.key] = r.value; });

    const recipient = targetEmail || settings['daily_email_recipient'] || 'wholesale@desukafashion.com';
    let baseUrl = settings['base_url'] || process.env.BASE_URL || 'https://catalog.desukafashion.com';
    if (baseUrl.includes('lms.desukafashion.com')) {
      baseUrl = 'https://catalog.desukafashion.com';
    }
    const showcaseUrl = `${baseUrl}/showcase/${token}`;
    const todayStr = new Date().toLocaleDateString('en-IN', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });

    // Check SMTP config from settings or environment
    const smtpHost = settings['smtp_host'] || process.env.SMTP_HOST;
    const smtpPort = parseInt(settings['smtp_port'] || process.env.SMTP_PORT || '587');
    const smtpUser = settings['smtp_user'] || process.env.SMTP_USER;
    const smtpPass = settings['smtp_pass'] || process.env.SMTP_PASS;
    const smtpFrom = settings['smtp_from'] || process.env.SMTP_FROM || 'wholesale@desukafashion.com';

    const whatsappShareText = encodeURIComponent(
      `*DESUKA by VS FASHION — Exclusive Wholesale Showcase*\n\n` +
      `📢 *ये सारे सैंपल कलेक्शन हैं, और डिटेल्स में देखने के लिए नीचे दिए हुए नंबर पर संपर्क करें*\n\n` +
      `Looking for more wholesale designs or customized sets? Chat directly with our Gandhi Nagar sales desk on WhatsApp or Telegram for live video preview and catalogs:\n` +
      `${showcaseUrl}\n\n` +
      `📍 IX/6362, Netaji Gali, Gandhi Nagar, Delhi — 110031\n` +
      `🧾 GSTIN: 07AKCPJ2754N1ZX (Govt. Verified B2B Wholesale)\n` +
      `⭐ For Any Help (Call, WhatsApp & Telegram — Old No.): +91 9718503340\n` +
      `✈️ Telegram Link: https://t.me/+919718503340\n` +
      `📞 Expect call from our team starting from +9179655XXXXX\n` +
      `💬 Sales Desk WhatsApp: +91 8796443844\n` +
      `🌐 https://www.desukafashion.com`
    );
    const whatsappShareLink = `https://api.whatsapp.com/send?text=${whatsappShareText}`;
    const telegramShareLink = `https://t.me/share/url?url=${encodeURIComponent(showcaseUrl)}&text=${encodeURIComponent('DESUKA by VS FASHION — Exclusive Wholesale Showcase (Important Old No. Call/Telegram: +91 9718503340)')}`;

    const htmlBody = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #0f172a; color: #f8fafc; border-radius: 12px; overflow: hidden; border: 1px solid #334155;">
        <div style="background: linear-gradient(135deg, #4f46e5, #7c3aed); padding: 24px; text-align: center;">
          <h1 style="margin: 0; font-size: 24px; letter-spacing: 2px; color: #ffffff;">DESUKA by VS FASHION</h1>
          <p style="margin: 6px 0 0; color: #e2e8f0; font-size: 13px; letter-spacing: 1px;">EXCLUSIVE 36-HOUR VIP WHOLESALE SHOWCASE</p>
        </div>

        <div style="padding: 24px;">
          <p style="font-size: 15px; line-height: 1.5; color: #cbd5e1;">Good Morning Sales Team,</p>
          <p style="font-size: 14px; line-height: 1.6; color: #94a3b8;">
            Here is your curated catalog showcase link for <strong>${todayStr}</strong>. This VIP link is valid for <strong>36 hours only</strong>. Share it with clients who reach out via WhatsApp Business.
          </p>

          <div style="background: #1e293b; border-radius: 8px; padding: 18px; margin: 20px 0; border: 1px solid #475569; text-align: center;">
            <p style="margin: 0 0 10px; font-size: 12px; color: #94a3b8; text-transform: uppercase; letter-spacing: 1px;">Customer 36h Showcase Link</p>
            <a href="${showcaseUrl}" target="_blank" style="display: inline-block; background: #4f46e5; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 6px; font-weight: bold; font-size: 15px; word-break: break-all;">
              Open 36h Showcase Preview
            </a>
            <p style="margin: 12px 0 0; font-size: 12px; color: #38bdf8; word-break: break-all;">
              ${showcaseUrl}
            </p>
          </div>

          <div style="text-align: center; margin-bottom: 24px; display: flex; justify-content: center; gap: 10px; flex-wrap: wrap;">
            <a href="${whatsappShareLink}" target="_blank" style="display: inline-block; background: #25d366; color: #ffffff; text-decoration: none; padding: 10px 18px; border-radius: 6px; font-weight: bold; font-size: 14px;">
              💬 Share Directly to WhatsApp
            </a>
            <a href="https://t.me/+919718503340" target="_blank" style="display: inline-block; background: #229ED9; color: #ffffff; text-decoration: none; padding: 10px 18px; border-radius: 6px; font-weight: bold; font-size: 14px;">
              ✈️ Chat on Telegram (+91 9718503340)
            </a>
          </div>

          <div style="background: #1e293b; border-radius: 8px; padding: 16px; margin-bottom: 20px; border-left: 4px solid #f59e0b;">
            <h4 style="margin: 0 0 8px; font-size: 13px; color: #f59e0b; text-transform: uppercase;">Showcase Rules & Security</h4>
            <ul style="margin: 0; padding-left: 18px; font-size: 13px; color: #cbd5e1; line-height: 1.6;">
              <li>Prices, set quantities, and stock numbers are strictly hidden from clients.</li>
              <li>Only default clean catalog images are displayed.</li>
              <li>After 36 hours, the link gracefully redirects clients to connect with sales team numbers.</li>
            </ul>
          </div>

          <div style="border-top: 1px solid #334155; padding-top: 16px; font-size: 12px; color: #64748b; line-height: 1.6;">
            <p style="margin: 2px 0;"><strong>VS FASHION — DESUKA</strong></p>
            <p style="margin: 2px 0;">📍 IX/6362, Netaji Gali, Gandhi Nagar, Delhi — 110031</p>
            <p style="margin: 2px 0;">🧾 GSTIN: <strong style="color: #38bdf8;">07AKCPJ2754N1ZX</strong> (Verified B2B Wholesale)</p>
            <p style="margin: 2px 0;">⭐ <strong>Call & Telegram (Important Old No.):</strong> <a href="https://t.me/+919718503340" style="color: #38bdf8; text-decoration: none;">+91 9718503340</a> | 📞 Expect call from +9179655XXXXX | 📧 wholesale@desukafashion.com</p>
            <p style="margin: 2px 0;">🌐 <a href="https://www.desukafashion.com" style="color: #64748b;">https://www.desukafashion.com</a></p>
          </div>
        </div>
      </div>
    `;

    if (smtpHost && smtpUser && smtpPass) {
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: smtpPort,
        secure: smtpPort === 465,
        auth: {
          user: smtpUser,
          pass: smtpPass
        }
      });

      await transporter.sendMail({
        from: `"DESUKA by VS FASHION" <${smtpFrom}>`,
        to: recipient,
        subject: `[DESUKA B2B] Today's 36-Hour VIP Showcase Link (${new Date().toLocaleDateString('en-IN')})`,
        html: htmlBody,
      });

      console.log(`[Showcase Email] Successfully sent daily link to ${recipient}`);
      return { success: true, message: `Email sent to ${recipient}` };
    } else {
      console.log(`[Showcase Email] SMTP credentials not set. Showcase URL generated: ${showcaseUrl}`);
      // Record in settings as last generated link so it can be copied directly
      await query(
        `INSERT INTO showcase_settings (key, value, updated_at)
         VALUES ('last_generated_url', $1, NOW())
         ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = NOW()`,
        [showcaseUrl]
      );
      return { success: true, message: `Showcase link generated: ${showcaseUrl} (SMTP not configured for automatic outgoing email)` };
    }
  } catch (err: any) {
    console.error('[Showcase Email] Failed to send email:', err);
    return { success: false, message: err.message || 'Failed to send email' };
  }
}

// Push daily showcase URL to LMS webhook (https://lms.desukafashion.com/api/catalog/daily-link)
export async function pushDailyShowcaseToLMS(
  token: string,
  title = "Today's Catalog Showcase"
): Promise<{ success: boolean; status?: number; message: string; url: string }> {
  let showcaseUrl = `https://catalog.desukafashion.com/showcase/${token}`;
  try {
    const settingsRes = await query("SELECT value FROM showcase_settings WHERE key = 'base_url'");
    let baseUrl = settingsRes.rows[0]?.value || process.env.BASE_URL || 'https://catalog.desukafashion.com';
    if (baseUrl.includes('lms.desukafashion.com')) {
      baseUrl = 'https://catalog.desukafashion.com';
    }
    baseUrl = baseUrl.replace(/\/+$/, '');
    showcaseUrl = `${baseUrl}/showcase/${token}`;

    const lmsUrl = process.env.LMS_DAILY_LINK_URL || 'https://lms.desukafashion.com/api/catalog/daily-link';
    const apiKey = process.env.CATALOG_WEBHOOK_SECRET || 'desuka_catalog_sync_2026';

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);

    const response = await fetch(lmsUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
      },
      body: JSON.stringify({
        url: showcaseUrl,
        title,
      }),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    const responseText = await response.text().catch(() => '');
    if (!response.ok) {
      console.error(`[Showcase LMS Sync] Failed (${response.status}): ${responseText}`);
      return {
        success: false,
        status: response.status,
        message: `LMS responded with ${response.status}: ${responseText || response.statusText}`,
        url: showcaseUrl,
      };
    }

    console.log(`[Showcase LMS Sync] Successfully published daily link to LMS (${response.status}): ${showcaseUrl}`);
    return {
      success: true,
      status: response.status,
      message: `Published to LMS: ${showcaseUrl}`,
      url: showcaseUrl,
    };
  } catch (err: any) {
    console.error('[Showcase LMS Sync] Error pushing daily link to LMS:', err);
    return {
      success: false,
      message: err?.message || 'Failed to push daily link to LMS',
      url: showcaseUrl,
    };
  }
}

// Daily 9:30 AM IST Cron Job — Generate Showcase Link & Publish to LMS
export function initializeShowcaseCron(): void {
  cron.schedule('30 9 * * *', async () => {
    console.log('[Showcase Cron] Triggering 9:30 AM IST daily showcase generation & LMS publish...');
    try {
      await purgeExpiredShowcaseLinks();
      const link = await generateShowcaseLink();
      await pushDailyShowcaseToLMS(link.token, "Today's Catalog Showcase");
      await sendShowcaseEmail(link.token);
    } catch (err) {
      console.error('[Showcase Cron] Daily 9:30 AM showcase generation/publish failed:', err);
    }
  }, {
    timezone: 'Asia/Kolkata'
  });

  console.log('[Showcase Cron] Daily 9:30 AM IST showcase generation & LMS publish cron job initialized.');
}
