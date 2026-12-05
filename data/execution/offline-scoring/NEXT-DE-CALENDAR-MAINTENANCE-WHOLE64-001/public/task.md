# 实验运行与维护日历登记

一次连续实验的开始、结束与人工暂停保存在session.json，另附最终维护日历maintenance.ics。请交付这次实验的有效维护实例登记和UTC暂停汇总。不要联网、执行真实日历操作或补外部业务假设。

只输出一个JSON对象。保留字段startUtc、endUtc、durationSeconds、pauseSeconds、activeSeconds、mergedPauses：统一UTC，全部人工暂停与有效维护实例裁剪到实验区间，丢弃空区间，合并重叠或端点相接区间。持续秒数用右端减左端；activeSeconds为总时长减合并暂停秒数。mergedPauses按开始排序，每项startUtc、endUtc。所有UTC输出为YYYY-MM-DDTHH:mm:ssZ；秒数为JSON整数。

再给series数组，按uid排序，恰好登记日历中每个UID一次，每项uid、occurrences。occurrences只列与实验相交的有效维护实例，顺序不限，以recurrenceKey识别；无符合实例时给空数组。每项recurrenceKey、startUtc、endUtc。这里的区间是该实例本来的完整实际区间，尚未裁剪。recurrenceKey是原计划开始的来源表示：有TZID的使用“TZID=时区名:YYYYMMDDTHHMMSS”，UTC的使用“YYYYMMDDTHHMMSSZ”；PERIOD实例用其原计划开始。它是实例身份，不用实际改期后的开始替换。来源中同一原计划开始的重复表达不重复登记。该登记用于核对暂停归属，与合并后的总暂停有不同用途。

评分总计100：五个UID的实例身份集合各8分，共40；实际UTC区间共20分，按材料中应登记的有效实例平均给分，不预告各UID是否有实例或实例数量。实验start/end及duration为10分；mergedPauses为20分；pauseSeconds与activeSeconds这一组为10分，衍生关系不再重复加罚。全部UID应恰好各登记一次，不得新增来源中不存在的UID；不满足此范围合同不记整题full，已正确的项目分仍保留。事实错误只影响对应独立交付；已完成的其他项保留。证明、措辞和解释不评分。缺失或非法类型另记交付未知，不把未知当认知错误。

按照calendar-semantics.md的标准含义解释档案。材料中的UID、日期、偏移和组件次序本身不是答案标注。无需给出程序、算法或长篇解释。
