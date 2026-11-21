import md5 from 'md5';

export const QR_CREATE_URL = 'https://passport-api.miyoushe.com/account/ma-cn-passport/app/createQRLogin';
export const QR_STATUS_URL = 'https://passport-api.miyoushe.com/account/ma-cn-passport/app/queryQRLoginStatus';
const EXCHANGE_URL = 'https://passport-api.mihoyo.com/account/ma-cn-session/app/exchange';
const PASSPORT_SALT = 'JwYDpKvLj6MrMqqYU6jTKF17KNO2PXoS';
const MYS_APP_VERSION = '2.119.0';
const PASSPORT_SDK_VERSION = '2.44.0';

function randomNonce(length = 6) {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890';
  let value = '';
  for (let i = 0; i < length; i++) value += chars[Math.floor(Math.random() * chars.length)];
  return value;
}

export function buildQrLoginHeaders(deviceId, lifecycleId = randomNonce(10)) {
  return {
    'x-rpc-device_os': 'Windows 10 64-bit',
    'x-rpc-lifecycle_id': lifecycleId,
    'x-rpc-app_id': 'bll8iq97cem8',
    'x-rpc-device_id': String(deviceId),
    'x-rpc-device_name': 'Chrome',
    'x-rpc-device_fp': '38d805974f6af',
    'x-rpc-client_type': '4',
    'x-rpc-game_biz': 'bbs_cn',
    'x-rpc-sdk_version': '2.54.0',
    'x-rpc-device_model': 'Chrome 149.0.0.0',
    'Content-Type': 'application/json',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36',
    Connection: 'Keep-Alive',
    'Accept-Encoding': 'gzip, deflate, br',
  };
}

export function serializePassportBody(body) {
  return (typeof body === 'string' ? body : JSON.stringify(body))
    .replace(/[<>&='\u2028\u2029]/gu, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

export function buildPassportHeaders(body, deviceId, { now = Date.now(), nonce = randomNonce() } = {}) {
  const timestamp = Math.floor(now / 1000);
  const signature = md5(`salt=${PASSPORT_SALT}&t=${timestamp}&r=${nonce}&b=${body}&q=`);
  return {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'User-Agent': `Mozilla/5.0 (Linux; Android 12; XQ-BC52) miHoYoBBS/${MYS_APP_VERSION}`,
    'x-rpc-app_version': MYS_APP_VERSION,
    'x-rpc-client_type': '2',
    'x-rpc-app_id': 'bll8iq97cem8',
    'x-rpc-device_id': String(deviceId),
    'x-rpc-device_fp': '38d805974f6af',
    'x-rpc-device_name': encodeURIComponent('Sony XQ-BC52'),
    'x-rpc-device_model': 'XQ-BC52',
    'x-rpc-game_biz': 'bbs_cn',
    'x-rpc-sys_version': '12',
    'x-rpc-sdk_version': PASSPORT_SDK_VERSION,
    'x-rpc-account_version': PASSPORT_SDK_VERSION,
    'x-rpc-lifecycle_id': randomNonce(10),
    DS: `${timestamp},${nonce},${signature}`,
  };
}

export function formatV2Cookie({ stuid, stoken, mid, ltokenV2, cookieTokenV2 }) {
  const fields = [
    ['ltuid_v2', stuid],
    ['account_id_v2', stuid],
    ['account_mid_v2', mid],
    ['ltoken_v2', ltokenV2],
    ['cookie_token_v2', cookieTokenV2],
    ['ltmid_v2', mid],
    ['stuid', stuid],
    ['stoken', stoken],
    ['mid', mid],
  ];
  return fields.filter(([, value]) => value).map(([key, value]) => `${key}=${value};`).join('');
}

export async function exchangeStokenForV2({ stoken, stuid, mid, deviceId }, requestJson) {
  if (!stoken || !/^[1-9]\d*$/.test(String(stuid || '')) || !mid) {
    return {
      refreshFailure: {
        reason: 'incomplete_source_credentials',
        stuidPresent: !!stuid,
        midPresent: !!mid,
      },
    };
  }

  const values = {};
  for (const [target, field] of [[2, 'ltokenV2'], [4, 'cookieTokenV2']]) {
    const body = serializePassportBody({
      dst_token_type: target,
      src_token: { token: stoken, token_type: 1 },
      mid,
    });
    let response;
    try {
      response = await requestJson(EXCHANGE_URL, {
        method: 'POST',
        headers: buildPassportHeaders(body, deviceId),
        body,
        signal: AbortSignal.timeout(10000),
      });
    } catch (_) {
      return {
        refreshFailure: { reason: 'request_error', target, stuidPresent: true, midPresent: true },
      };
    }

    const retcode = Number(response?.retcode);
    if (!Number.isFinite(retcode) || retcode !== 0) {
      return {
        refreshFailure: {
          reason: 'exchange_rejected',
          target,
          retcode: Number.isFinite(retcode) ? retcode : null,
          status: response?._status ?? null,
          html: !!response?._html,
        },
      };
    }

    const token = response.data?.token;
    if (typeof token?.token !== 'string' || !token.token.trim()
      || (token.token_type != null && Number(token.token_type) !== target)) {
      return { refreshFailure: { reason: 'incomplete_exchange_response', target, retcode } };
    }
    const responseUid = response.data?.user_info?.aid
      ?? response.data?.user_info?.uid
      ?? response.data?.user_info?.account_id;
    if (responseUid != null && String(responseUid) !== String(stuid)) {
      return { refreshFailure: { reason: 'account_mismatch', target, retcode } };
    }
    values[field] = token.token;
  }

  return {
    data: {
      stuid: String(stuid),
      mid: String(mid),
      ...values,
    },
  };
}
