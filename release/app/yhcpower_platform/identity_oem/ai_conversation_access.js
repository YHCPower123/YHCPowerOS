// Presentation only. Authentication and billing remain authoritative on the server.
export function conversationAccessCode(reason) {
  const code = reason instanceof Error ? reason.message : reason;
  if (code === 'ACCOUNT_SESSION_REQUIRED' || code === 'AI_CHAT_SIGN_IN_REQUIRED') return 'LOGIN';
  if (code === 'SOURCE_POINTS_INSUFFICIENT') return 'TOP_UP';
  return null;
}

export function conversationAccessPrompt(code) {
  if (code === 'LOGIN') return {
    kind: 'LOGIN', title: '登录后继续',
    description: '文字和附件已保留。登录后，请再次点击发送。', action: '微信登录',
  };
  if (code === 'TOP_UP') return {
    kind: 'TOP_UP', title: '源力点不足',
    description: '这次请求未完成，输入已保留。请查看余额并充值后重试。', action: '前往充值',
  };
  return null;
}
