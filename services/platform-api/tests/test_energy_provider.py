import unittest
from unittest.mock import patch
from yhcpower_platform.identity_oem import wechat_identity as wx

class Delivery(unittest.TestCase):
    def setUp(self):
        self.client=wx.WechatIdentityClient(lambda src:('example-app','example-only') if src=='mini-program' else None)

    def test_subscription_inventory_never_sends_or_refreshes_forcefully(self):
        with patch.object(wx,'_request',side_effect=[{'access_token':'stub'},{'data':[]}]) as req:
            self.assertEqual(self.client.mini_program_templates(),[])
            self.assertEqual([x.args[0] for x in req.call_args_list],['/cgi-bin/stable_token','/wxaapi/newtmpl/gettemplate'])
            self.assertFalse(req.call_args_list[0].kwargs['body']['force_refresh'])
            self.assertNotIn('body',req.call_args.kwargs)

    def test_one_template_request_and_no_automatic_retry(self):
        message={'template_id':'example','touser':'lab','page':'pages/alarm/index?message=1',
                 'miniprogram_state':'trial','data':{'thing1':{'value':'仿真告警'}},'lang':'zh_CN'}
        with patch.object(wx,'_request',side_effect=[{'access_token':'stub'},wx.WechatIdentityError('UPSTREAM_FAILED')]) as req:
            with self.assertRaises(wx.WechatIdentityError):
                self.client.send_mini_alarm('/cgi-bin/message/subscribe/send',message)
            self.assertEqual(req.call_count,2)
            self.assertEqual(req.call_args.kwargs['body'],message)
        with patch.object(wx,'_request') as req:
            for change in ({'miniprogram_state':'formal'},{'page':'pages/workspace/index'},{'extra':'x'}):
                with self.assertRaises(wx.WechatIdentityError):
                    self.client.send_mini_alarm('/cgi-bin/message/subscribe/send',{**message,**change})
            with self.assertRaises(wx.WechatIdentityError):
                self.client.send_mini_alarm('/other',message)
            req.assert_not_called()
if __name__=='__main__': unittest.main()
