"""Voice input: a short recording becomes text through Tencent Cloud speech recognition."""
import asyncio
import base64
from datetime import datetime, timezone
from hashlib import sha256
import hmac
import http.client
import io
import json
import logging
from time import time
import wave

from fastapi import APIRouter, HTTPException, Request, Response

from .account_service import AccountError
from .product_web_login import HEADERS, PREFIX

HOST = 'asr.tencentcloudapi.com'
MAX_SECONDS = 30
SAMPLE_RATE = 16_000
MAX_AUDIO_BYTES = 1_000_000
VOICE = PREFIX + '/voice'


class VoiceError(Exception):
    """The recording could not be recognised; the provider's code goes to the log only."""


def audio_format(audio):
    """'wav' for a recording in the agreed form, else None."""
    if audio[:4] == b'RIFF':
        try:
            with wave.open(io.BytesIO(audio), 'rb') as stream:
                frames = stream.getnframes()
                if (stream.getframerate() == SAMPLE_RATE and stream.getnchannels() == 1 and stream.getsampwidth() == 2
                        and SAMPLE_RATE // 4 <= frames <= SAMPLE_RATE * MAX_SECONDS and len(stream.readframes(frames)) == frames * 2):
                    return 'wav'
        except (EOFError, ValueError, wave.Error):
            pass
    return None


def signed_headers(payload, secret_id, secret_key, stamp):
    """Tencent Cloud API 3.0 signature (TC3-HMAC-SHA256)."""
    day = datetime.fromtimestamp(stamp, timezone.utc).strftime('%Y-%m-%d')
    content_type = 'application/json; charset=utf-8'
    canonical = '\n'.join(('POST', '/', '', f'content-type:{content_type}', f'host:{HOST}', '', 'content-type;host',
                           sha256(payload).hexdigest()))
    scope = f'{day}/asr/tc3_request'
    to_sign = '\n'.join(('TC3-HMAC-SHA256', str(stamp), scope, sha256(canonical.encode()).hexdigest()))
    key = ('TC3' + secret_key).encode()
    for part in (day, 'asr', 'tc3_request'):
        key = hmac.digest(key, part.encode(), 'sha256')
    signature = hmac.digest(key, to_sign.encode(), 'sha256').hex()
    return {
        'Content-Type': content_type, 'Host': HOST, 'X-TC-Action': 'SentenceRecognition',
        'X-TC-Version': '2019-06-14', 'X-TC-Timestamp': str(stamp),
        'Authorization': f'TC3-HMAC-SHA256 Credential={secret_id}/{scope}, SignedHeaders=content-type;host, Signature={signature}',
    }


class TencentVoice:
    def __init__(self, credential_file):
        self.credential_file = credential_file

    def available(self):
        return self.credential_file.is_file()

    def transcribe(self, audio, kind):
        try:
            settings = json.loads(self.credential_file.read_text(encoding='utf-8'))
            secret_id, secret_key = settings['secretId'].strip(), settings['secretKey'].strip()
            if not secret_id or not secret_key:
                raise ValueError
        except (OSError, TypeError, ValueError, KeyError, AttributeError):
            raise VoiceError('CREDENTIAL') from None
        payload = json.dumps({
            'EngSerViceType': '16k_zh', 'SourceType': 1, 'VoiceFormat': kind, 'DataLen': len(audio),
            'Data': base64.b64encode(audio).decode(), 'HotwordList': '源和储|11,置信出力|8,峰谷电价|8,光伏消纳|8',
        }, ensure_ascii=False).encode()
        connection = http.client.HTTPSConnection(HOST, timeout=10)
        try:
            connection.request('POST', '/', body=payload, headers=signed_headers(payload, secret_id, secret_key, int(time())))
            result = json.loads(connection.getresponse().read(65536))['Response']
            if 'Error' in result:
                raise VoiceError(str(result['Error'].get('Code')))
            return (result.get('Result') or '').strip()
        except (OSError, ValueError, KeyError, TypeError, AttributeError, http.client.HTTPException):
            raise VoiceError('UPSTREAM') from None
        finally:
            connection.close()


def create_voice_router(web, voice):
    router = APIRouter()
    slots = asyncio.Semaphore(4)

    def fail(status, code):
        return HTTPException(status, code, headers=HEADERS)

    async def speaker(request):
        user = await web.current_user(request)
        if not voice.available():
            raise fail(503, 'VOICE_UNAVAILABLE')
        try:
            web.accounts.throttle('voice:' + user['userId'])
        except AccountError:
            raise fail(429, 'VOICE_LIMIT') from None

    async def recognise(request):
        if slots.locked():
            raise fail(429, 'VOICE_LIMIT')
        async with slots:
            audio = bytearray()
            try:
                async with asyncio.timeout(12):
                    async for chunk in request.stream():
                        audio.extend(chunk)
                        if len(audio) > MAX_AUDIO_BYTES:
                            raise fail(413, 'VOICE_AUDIO_TOO_LARGE')
            except TimeoutError:
                raise fail(408, 'VOICE_AUDIO_TIMEOUT') from None
            audio = bytes(audio)
            kind = audio_format(audio)
            if kind is None:
                raise fail(422, 'VOICE_AUDIO_INVALID')
            try:
                return await asyncio.to_thread(voice.transcribe, audio, kind)
            except VoiceError as error:
                logging.getLogger(__name__).warning('Voice input failed: %s', error)
                raise fail(503, 'VOICE_UNAVAILABLE') from None

    @router.get(VOICE, include_in_schema=False)
    async def available(request: Request, response: Response):
        web.check(request)
        response.headers.update(HEADERS)
        return {'available': voice.available()}

    @router.post(VOICE, include_in_schema=False)
    async def transcribe(request: Request, response: Response):
        await speaker(request)
        response.headers.update(HEADERS)
        return {'text': await recognise(request)}

    return router
