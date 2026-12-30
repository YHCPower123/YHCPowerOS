"""Mini-program transport boundary. Deliberately not mounted on any shared service.

A cloud installation must supply its verified code exchange, a scoped notification
workflow, an approved template with matching slots and an authenticated sender.
None of these are inferred from the receive URL or a device's subscription claims.
"""
from collections.abc import Callable
import re

from .wechat_identity import WechatIdentity

_PAGE = 'pages/alarm/index?message='
_VISIBLE = frozenset(('event','title','grade','label','reading','at','state','actor','confirmed','ended'))


class MiniAlarmService:
    def __init__(self, app_id: str, template: str,
                 exchange: Callable[[str], WechatIdentity],
                 apply: Callable[[WechatIdentity, int, str], dict]):
        if not app_id or not template or not callable(exchange) or not callable(apply):
            raise ValueError('Alarm transport not configured')
        self.app_id = app_id
        self.template = template
        self._exchange = exchange
        self._apply = apply

    def _check(self, who: WechatIdentity) -> None:
        if not isinstance(who, WechatIdentity) or who.app_id != self.app_id or not who.open_id:
            raise PermissionError('Alarm unavailable')

    def receive(self, body: dict) -> dict:
        """Only a fresh mini code and a delivery reference. No registration or entitlement grant.
        apply rechecks binding, tenant, consent, scope and message under the action lock.
        subscribe records an opt-in request, never an entitlement or proof of provider delivery.
        """
        if (not isinstance(body,dict) or set(body) != {'code','message','op'}
                or body['op'] not in ('read','subscribe','confirm')
                or type(body['message']) is not str or not re.fullmatch(r'[1-9][0-9]{0,15}',body['message'])
                or type(body['code']) is not str or not 1 <= len(body['code']) <= 256):
            raise PermissionError('Alarm unavailable')
        identity = self._exchange(body['code'])
        self._check(identity)
        message = int(body['message'])
        if message >= 2**53:
            raise PermissionError('Alarm unavailable')
        item = self._apply(identity,message,body['op'])
        if not item or item.get('id') != message:
            raise PermissionError('Alarm unavailable')
        return {'notice':{k:v for k,v in item.items() if k in _VISIBLE},'template':self.template}

    def deliver_claimed(self, identity: WechatIdentity, message: int, claim: Callable,
                        send: Callable[[str,dict],dict]) -> None:
        """claim must atomically reserve an unsent notification and its consent for identity.
        Leave an indeterminate send reserved for reconciliation. Never auto-retry it.
        """
        self._check(identity)
        if type(message) is not int or not 0 < message < 2**53:
            raise PermissionError('Alarm unavailable')
        item = claim(identity,message)
        if (not item or item.get('id') != message or item.get('state') != 'new'
                or item.get('recipient') != identity.open_id or item.get('app') != self.app_id):
            raise PermissionError('Alarm unavailable')
        envelope = {
            'touser': identity.open_id, 'template_id':self.template, 'lang':'zh_CN',
            'page':_PAGE+str(message),
            'data':{'thing1':{'value':item['label'][:20]}, 'phrase2':{'value':item['grade']},
                    'thing3':{'value':item['title'][:20]}, 'time4':{'value':item['at']}}
        }
        reply=send('/cgi-bin/message/subscribe/send',envelope)
        if not isinstance(reply,dict) or type(reply.get('errcode')) is not int or reply['errcode'] != 0:
            raise RuntimeError('WeChat delivery unconfirmed')
