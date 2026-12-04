/** Configuration-only report fields cannot establish the outgoing request cap. */
export function generationConfigDisplay(maxTokens: unknown, truncationRate: unknown, lang: 'zh' | 'en') {
  const configured = typeof maxTokens === 'number' && Number.isSafeInteger(maxTokens) && maxTokens > 0 ? maxTokens : null;
  const truncation = typeof truncationRate === 'number' && Number.isFinite(truncationRate)
    && truncationRate >= 0 && truncationRate <= 100 ? truncationRate : null;
  const unknown = lang === 'en' ? 'unknown' : '未知';
  return {
    label: lang === 'en' ? 'maxTokens config' : 'maxTokens 配置',
    configuredValue: configured === null ? unknown : configured.toLocaleString('en-US'),
    truncationValue: truncation === null ? unknown : `${truncation}%`,
    truncationRate: truncation,
    actualOutputLimit: 'unknown' as const,
    disclosure: lang === 'en'
      ? 'This is a scheduling or historical configuration value. It does not establish a total output cap, loaded context, or independent thinking budget. Check saved request and backend evidence. Missing truncation data remains unknown.'
      : '这是调度或历史配置值，不能据此确认总输出上限、已加载上下文或独立思考预算；请核对保存的实际请求与后端证据。截断数据缺失时保留未知。',
  };
}
