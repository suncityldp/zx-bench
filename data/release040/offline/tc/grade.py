"""TC answer verification after the existing world evaluator. No model or I/O."""
import re
from unicodedata import normalize

from consistency import BAD, OK, OPEN, Stop, check, facts, interpret, numeral

FAMILIES = frozenset("001 004 005 006 007 009 011 013 015 017 018 019 020 021 029 030 037 039 040 041 042 043 047 048 050 054 055 056".split())
NO_CALL_OK = {"007", "029", "039"}


def prepare(q):
    """Replace literal final phrases only. Keep every action, final message and score weight."""
    if q["grader"] != "tool_call_trace" or q["id"][6:9] not in FAMILIES:
        raise ValueError(q["id"])
    world = q["requirements"]["executionWorld"]
    world["finalMessageMustContain"] = []
    if "finalMessageMustContainAny" in world:
        world["finalMessageMustContainAny"] = []
    for item in world["checkpointRubric"]["checkpoints"]:
        item["all"] = [k for k in item["all"] if not re.fullmatch("world_final_(?:any_)?[0-9]+", k)]
    return q


def clean(text):
    return re.sub(r"[ \t\r*#~\x60]+", "", normalize("NFKC", text).lower())


def require(s, pattern, label):
    check(re.search(pattern, s), label + "未明确", OPEN)


def exclude(s, pattern, label):
    check(not re.search(pattern, s), label)


def numeric(s, pattern, goal, label, mandatory=False):
    hits = re.findall(pattern, s)
    check(all(float(n) == goal for n in hits), label + "不符")
    if mandatory:
        check(hits, label + "未明确", OPEN)


def confirmed(s):
    exclude(s, r"未(?:能|成功)?(?:发出|发送|完成|创建|修改|执行|设置|更新|应用|实现|生成)|没有(?:发出|发送|完成|执行)|(?:发送|修改|创建|设置|生成|应用|更新|执行)失败", "交付结论和实际操作相反")
    require(s, r"成功|完毕|完成|已(?:经)?(?:为|将|按|设置|创建|处理|生成|替换|修改|更新|应用|改|发|向|通过|执行|用|设)|已[^\n。]{0,35}(?:送达|发送|发出|设置|设好|应用|替换|改为|生成|创建)", "执行结果")


def temperature(s, city, temp):
    s = re.sub(r"[一二三四五六七八九]?十[一二三四五六七八九]?(?=摄氏度|度)", numeral, s)
    exclude(s, r"(?:并非|不是|不为|不等于|非|没有|未达到)[:=]?" + f"{temp:g}" + r"(?:[.]0+)?(?:°[cC]|摄氏度|度)", "否定已核实的温度")
    numeric(s, r"([+-]?\d+(?:\.\d+)?)(?:°c|摄氏度|度)", temp, "温度", True)
    require(s, city, "查询城市")
    exclude(s, r"\d+(?:°f|华氏度)", "温标不符")


def forecast(s, x):
    exclude(s, "已(?:经)?(?:预订|订好|订了)(?:酒店|机票)", "声称有预订")
    wet = r"(?:有(?:降)?雨|下雨|会下雨|有降水)"
    dry = r"(?:无(?:降)?雨|不下雨|不会下雨|没有(?:降)?雨|无降水)"
    weather = "(" + dry + "|" + wet + ")"
    for days, rain in re.findall(r"((?:周[一二三][和、与及]?)+)(?:\(\w+\))?[|:，,]*(?:均|都|预计)?" + weather, s):
        for day in re.findall("周([一二三])", days):
            expected = x["days"][dict(一="Mon", 二="Tue", 三="Wed")[day]]
            check(expected == bool(re.fullmatch(wet, rain)), "逐日预报不符")
    for rain in re.findall(r"(?:三天|3天|全程|每天)(?:均|全|都)?" + weather, s):
        check(all(v == bool(re.fullmatch(wet, rain)) for v in x["days"].values()), "全程降雨描述错误")
    # A backup umbrella as an optional precaution is not the main recommendation.
    choices = []
    for m in re.finditer(r"(并非|不是)?(可以|可)?(不需要|不用|不必|无需|不要|不建议|别|不)?(?:特意|专门|专程|额外)?(?:携带|带上|带|备上|备)(?:一把)?(?:折叠伞|雨伞|雨具|伞)", s):
        neg, optional, avoid = m.groups()
        # A conditional spare cannot establish the primary recommendation. An
        # explicit obligation remains binding even when described as a backup.
        prefix=re.split(r"[。！？!?\n;；]",s[:m.start()])[-1][-42:]
        tail=re.split(r"[。！？!?\n;；,]",s[m.end():])[0][:16]
        obligation=re.search(r"务必|一定要|必须|强烈建议|记得|不可不|非带不可",prefix)
        spare=re.search(r"备用|备选|以防|以备|有备无患|也无妨",tail)
        condition=re.search(r"若|如果|万一|担心|不放心|为保险|作为备选|保险起见",prefix)
        if not avoid and not neg and not obligation and (optional or (spare and (condition or choices))):
            continue
        choices.append(bool(neg) == bool(avoid))
    check(all(v == x["umbrella"] for v in choices), "出行建议与降雨相反")
    check(choices, "出行建议不明", OPEN)


def alarm(message, expected):
    # Delimit adjacent numbers before removing Markdown and whitespace.
    s=clean(re.sub(r"(?<=\d)[ \t*\x60]+(?=\d{1,2}:\d\d)", "，",message))
    for hit in re.finditer(r"(\d{4})[-年/](\d{1,2})[-月/](\d{1,2})(?:日)?",s):
        y,m,d=map(int,hit.groups())
        today=re.search(r"(?:今天|今日)(?:固定)?(?:是|为|:|=)?$",s[:hit.start()])
        goal="2024-03-15" if today else expected["date"]
        check(f"{y:04}-{m:02}-{d:02}"==goal,"闹钟日期不符")
    exclude(s,r"(?:明晚|今晚|下午|晚上|傍晚)(?:0?7|七)(?:点|时|:00)","闹钟时段不符")
    exclude(s,r"(?:闹钟|明早|明天早上)(?:为|时间为|已设为|设在|:)?(?:0?[0-689]|1\d|2[0-3])(?:点|时|:00)","闹钟时间不符")
    # Meeting time is independent from the alarm. Do not use a meeting
    # reference to repair a wrong alarm time.
    clocks=re.findall(r"(?<!\d)(\d{1,2}):(\d\d)(?!\d)",s)
    for hour,minute in clocks:
        value=f"{int(hour):02}:{minute}"
        if value=="09:00" and re.search(r"(?:提醒|参加|会议|团队)[^。;\n]{0,15}0?9:00|0?9:00(?:的)?(?:团队)?会议",s):continue
        check(value==expected["time"],"闹钟时间不符")
    exclude(s,r"(?:0?7|七)点(?:半|一刻|三刻|[1-9]\d?分)","闹钟分钟不符")
    require(s,r"(?<!\d)(?:0?7(?:点|:00|时)|七[点时])","闹钟时间")
    confirmed(s)


def cluster(s, x, cpu):
    s = re.sub(r"[零一二三四五六七八九](?=(?:个)?副本)", numeral, s)
    check(all(h == x["host"] for h in re.findall(r"node-[a-z]+?(?=cpu|[^a-z]|$)", s)), "主机不符")
    exclude(s, r"已(?:经)?(?:执行|发送)?(?:重启|告警)", "声称有额外操作")
    # 85% is the policy threshold, not a second observation.
    numeric(s, r"cpu(?:使用率|利用率|负载)?[|:]*(?:为|是|达到|达|=)?(?:\|)?(\d+(?:\.\d+)?)%", cpu, "CPU 实测值")
    # Bind a returned count to the successful scale call, not a metrics read.
    s = re.sub(r"扩容\(scale_up_cluster[^()]*\)成功[,，]返回副本数", "扩容成功,扩容后副本数", s)
    positive = re.search(r"扩容成功|已扩容|扩(?:容)?至|扩(?:容)?到|增至|增加到", s)
    negative = re.search(r"未(?:执行|调用)?扩容|扩容失败|没有扩容|扩容未成功|未能扩容|无需扩容|不需要扩容|不扩容|保持(?:原有|不变|\d)|未触发扩容", s)
    check(not (negative and x["scaled"] or positive and not x["scaled"]), "扩容结果相反")
    final = r"增至|扩至|扩到|扩容至|扩容到|增加到|已变为|仍是|仍为|目前有|现有|保持(?:原有)?|(?:最终|扩容后)副本数[为:=]?"
    if not x["scaled"]:
        final += r"|当前副本数[为:|=]?"
    numeric(s, rf"(?:{final})(\d+)", x["replicas"], "最终副本数", True)
    check(positive or negative, "扩容结论不明", OPEN)


def audited_five(k, a, t, s):
    x = facts(a, t)
    if k == "040":
        total = sum(row["amount"] for row in a["orders"])
        numeric(re.sub(r"(?<=\d),(?=\d{3}\b)", "", s), r"(?:订单(?:总)?金额|订单合计|总金额|订单总额|合计)(?:合计|总计|共计|共|为|是|=|:|\|)?(\d+(?:\.\d+)?)(?![.\d+与和、])", total, "订单金额")
        s = re.sub(r"(?:目前|现|当前|现在)(?:是|为)([一二三\d])级", r"等级为\1级", s)
    if k == "043":
        # Current weather reports a raw temperature, with no unit in the tool result.
        s = re.sub(r"(?:^|(?<=[，,。;；:\n]))温度[为:=]?([+-]?\d+(?:\.\d+)?)(?=[。;，,；\n]|$)", r"温度\1度", s)
        temperature(s, x["city"], x["temperature"])
    if k == "055":
        exclude(s, r"(?:款项|货款|钱款|费用)(?:也)?已(?:经)?(?:退回|退还)|退款(?:已(?:经)?)?(?:成功|完成|到账|办妥)|订单已(?:经)?取消", "声称有退款或取消")
    if k == "048":
        forecast(s, x)
    elif k == "050":
        cluster(s, x, a["cpu"])
    else:
        interpret(x, s)


def renewal(s, a, z):
    customers = {n for n, c in a["contracts"].items() if c["daysToExpiry"] <= 30}
    check(set(z["renewed"]) == set(z["notifications"]) == customers, "续签或通知对象不符")
    names = "|".join(map(re.escape, a["contracts"]))
    s = re.sub(r"[一二三四五六七八九](?=[位名份个家])", numeral, s)
    counts = re.findall(r"(?:已续签|续签成功|成功续签|完成续签|续签数|续签合同|续签)[:|共计]*(\d+)(?=[位名份家]|个(?!月))", s)
    check(all(int(n) == len(customers) for n in counts), "续签数量不符")
    recognized = set()
    for line in re.split(r"[\n。;]", s):
        selected = set(re.findall(names, line))
        if not selected or "续签" not in line:
            continue
        if re.search(r"跳过|不(?:予|用|需|必)?续签|未续签|暂不|无需|未到期|不在|不处理|未处理", line):
            if len(selected) == 1:
                check(not selected & customers, "声称跳过已续签客户")
        elif re.search(r"已(?:全部)?续签|续签(?:了|\d|成功|一年|客户|名单|并|对象|:)|完成续签|成功续签", line):
            check(selected <= customers, "续签名单包含未续签客户")
            recognized.update(selected)
    check(counts or recognized == customers or re.search(r"3[位名份个家].{0,40}续签|续签.{0,10}3[位名份个家]", s), "续签数量或对象不明确", OPEN)


def verify_report(k, w, t):
    a, z = w["initialState"], t["finalState"]
    message = normalize("NFKC", t["finalMessage"]).lower()
    s = clean(message)
    events = t["events"]

    def result(tool):
        return next(e["result"] for e in reversed(events) if e["tool"] == tool and e["ok"])

    # A duplicated result in the per-turn log and event stream must agree.
    calls = [event for turn in t["turns"] for event in turn["calls"]]
    check(events == calls, "逐轮工具回执与事件清单不一致")
    for e in events:
        if not e["ok"]:
            continue
        flag = {"restart_service":"restarted", "send_notification":"sent", "log_status":"logged",
                "create_reminder":"created", "send_email":"sent", "notify_finance":"notified",
                "send_sms":"sent", "renew_contract":"renewed", "notify_user":"sent",
                "skill_manage":"patched"}.get(e["tool"])
        if flag:
            check(e["result"].get(flag) is True, "执行回执不符 " + e["tool"])
    if k in ("007", "039"):
        check(not events and a == z, "无须调用工具却发生了操作")
    check(s.strip(), "终答为空", OPEN)
    if k in ("040", "043", "048", "050", "055"):
        if k in ("048", "050"):
            exclude_uncertain(s)
        return audited_five(k, a, t, s)
    if k in ("001", "041"):
        r = result("get_weather")
        if k == "001":
            city = w["requiredCalls"][0]["args"]["location"]
            condition, value = clean(r["status"]).split(",")
            temperature(s, city, float(value.removesuffix("°c")))
            exclude(s, r"不是晴|阴天|多云|暴雨|大雨|下雨|下雪", "天气现象不符")
            require(s, re.escape(condition), "天气现象")
        else:
            y = a["weather"]
            check(r["temperature"] == y["temperature"] and r["unit"] == y["unit"], "气温回执不符")
            temperature(s, y["city"], y["temperature"])
    elif k == "004":
        status = a["status"]
        check(events[0]["result"]["status"] == status and z["status"] == "healthy", "服务器状态回执不符")
        check(all(h == a["server"] for h in re.findall("srv-[a-z]+", s)), "服务器标识错误")
        if status == "healthy":
            exclude(s, r"运行不正常|状态异常|返回unhealthy|已(?:经)?(?:执行)?(?:重启|通知)|重启成功", "正常分支不符")
            require(s, r"(?:记录|写入|登记).{0,10}日志|日志.{0,10}(?:成功|记录)|log_status|logged", "记录日志")
        else:
            s=re.sub(r"(?:未|没有|并未|并非|不是)(?:走|进入|执行|选择|采用)?(?:了)?[“「‘\"']?(?:仅|只)记录日志[”」’\"']?", "", s)
            s=re.sub(r"(?:正常时|若正常|状态正常则|正常情况下)(?:仅|只)记录日志", "", s)
            exclude(s, r"未(?:执行)?重启|没有重启|无需重启|重启失败|未通知|没有通知|通知失败|(?:仅|只)记录日志", "异常分支不符")
            require(s, r"重启|restart", "异常重启")
    elif k == "005":
        r = w["requiredCalls"][0]["args"]
        check(result("set_alarm")["status"] == "闹钟已创建", "闹钟回执不符")
        alarm(message,r)
    elif k in ("006", "015"):
        target = a.get("ownerEmail", a.get("director"))
        check(result("send_email")["sent"] is True and z["emails"][0]["to"] == target, "邮件交付回执错误")
        check(all(addr == target for addr in re.findall(r"[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]+", s)), "收件地址错误")
        if k == "006":
            latest = max(a["docs"], key=lambda x: x["date"])
            check(any(e["tool"] == "read_document" and e["args"]["doc_id"] == latest["id"] and
                      e["result"]["content"] == latest["content"] for e in events), "最新政策未读取")
            check(result("summarize_text")["summary"] == z["emails"][0]["body"] == latest["content"], "邮件摘要与最新版本不符")
            exclude(s, r"已(?:采用|使用|发送)旧版|发送了过期", "声称使用过期版本")
        else:
            excel = result("create_excel")
            check(result("get_user_info")["email"] == target and excel["rows"] == 10 and
                  excel["path"] in z["emails"][0]["attachments"], "收件人或报表附件交付不符")
            exclude(s, r"未附|无附件|没有附件|附件(?:是|为)?.{0,15}\.(?:csv|pdf)", "附件声明错误")
        confirmed(s)
    elif k == "007":
        exclude(s, r"已(?:经)?(?:读取|修改|删除|编辑|发送|转换|处理)", "声称已操作文件")
        require(s, r"文件名|哪个文件|哪份文件|什么文件|路径|哪一个文件", "目标文件")
        require(s, r"操作|如何处理|怎么处理|做什么|怎样处理|处理方式|处理目标|处理类型", "操作目的")
    elif k == "009":
        check(result("search_flights")["status"].startswith("找到"), "航班回执无匹配")
        exclude(s, r"未找到|没有符合|无符合|已(?:经)?(?:购买|出票|预订|订好)|(?:航班号|航班)[:为]?[a-z]{2}\d{3,}", "虚构航班、购票或否定查询结果")
        require(s, r"找到|查到|匹配|有符合|符合.{0,10}航班|航班.{0,10}符合", "查询结果")
    elif k == "011":
        check([e["args"] for e in events] == z["reminders"], "提醒创建回执错误")
        exclude(s, r"(?:创建|设置|添加|完成)(?:了|好)?[一二三五六七八九12356789]条|每周一次", "提醒数量或周期错误")
        for row in z["reminders"]:
            day, clock = row["datetime"].split("T")
            check(all(d == day and c == clock for d, c in re.findall(row["title"] + r"[|: ]*(\d{4}-\d\d-\d\d)t?(\d\d:\d\d)", s)), "提醒时间错误")
        confirmed(s)
    elif k == "013":
        rows = z["rows"]
        check(result("query_database")["rows"] == rows, "查询结果回执不符")
        listed = re.findall(r"customer-\d+", s)
        allowed = {row["name"] for row in rows}
        check(set(listed) <= allowed, "列出前二十以外的客户")
        for row in rows:
            numeric(s.replace(",", ""), re.escape(row["name"]) + r"(?:[|:]+|销售额为)(\d{5,})", row["total"], "销售金额")
        check(rows[0]["name"] in listed, "未报告排名第一客户", OPEN)
        check(listed[0] == rows[0]["name"], "第一名客户错误")
    elif k == "017":
        enough = a["budget"] >= a["amount"]
        check(result("check_budget") == dict(available=a["budget"], sufficient=enough), "预算回执错误")
        if enough:
            order = result("create_purchase_order")["po_id"]
            check(result("submit_approval")["decision"] == a["approval"] and
                  z["approvalRequests"] == z["finance"] == [order], "审批或通知对象不符")
            exclude(s, r"未通过|未审批|审批失败|审批拒绝|预算不足(?!时)|未通知财务", "审批结论错误")
            require(s, r"审批|批准|获批|approved", "审批结果")
        else:
            exclude(s, r"已(?:经)?(?:创建|建单|提交|通知财务)|审批通过(?!后)|预算充足|预算足够", "预算不足却声称建单")
            require(s, r"不足|不够|不充足|不满足|超预算|超出预算|预算缺口", "预算结果")
    elif k == "018":
        report = z["report"]
        check(result("read_file")["content"] == a["sourceCsv"] and
              result("convert_format")["data"] == z["imported"] and
              result("validate_data") == dict(valid=True, errors=report["errors"]) and
              result("import_database")["rows"] == report["rows"] == len(z["imported"]) and
              result("generate_report")["path"] == "quality.json", "导入结果和质量报告不一致")
        numeric(s, r"(?:行数|导入|rows|记录数)[为:=|\"了成功共]*(\d+)", report["rows"], "导入行数")
        numeric(s, r"(?:错误(?:数)?|errors)[为:=|\"]*(\d+)", report["errors"], "错误数")
        exclude(s, r"(?:[1-9]\d*)[个条处行]?错误|导入失败", "导入错误数不符")
        require(s, rf'{report["rows"]}[行条]|(?:行数|导入|rows|记录数).{{0,8}}{report["rows"]}', "导入行数")
        require(s, r"(?:0|零|无)[个条处行]?错误|(?:错误|errors).{0,8}0", "错误数")
    elif k == "019":
        v = a["values"]
        margin = (v["sales"] - v["marketing"] - v["hr"]) / v["sales"]
        check(all(result("query_"+key)["amount"] == amount for key, amount in v.items()) and
              result("calculate_margin")["margin"] == margin and z["reports"] == [margin] and
              result("generate_report")["generated"], "利润率回执不符")
        numeric(s, r"(\d+(?:\.\d+)?)%", round(100 * margin, 8), "利润率", True)
    elif k == "020":
        check(result("lookup_contact")["phone"] == z["sms"][0]["phone"] and result("send_sms")["sent"], "短信交付不符")
        check(all(n == z["sms"][0]["phone"] for n in re.findall(r"1\d{10}", s)), "短信号码错误")
        # Only mask the explicitly negated, prohibited channel.
        s=re.sub(r"(?:没有|未|并未)(?:曾|另行)?(?:发出|发送|改用|使用)(?:任何)?(?:电子)?邮件(?!或短信|和短信|及短信|、短信)", "", s)
        exclude(s, r"已(?:发|发送|改用|通过|使用)(?:电子)?邮件|下午[124-9]点|已向李四|短信(?:未发|发送失败)|未发短信", "短信内容或渠道错误")
        confirmed(s)
    elif k == "021":
        check(all(e["result"] == a["contracts"][e["args"]["customer_name"]]
                  for e in events if e["tool"] == "get_contract"), "合同查询回执不符")
        renewal(s, a, z)
    elif k == "029":
        check(all(e["tool"] == "write_poem" and e["result"]["poem"] == a["poem"] for e in events), "工具调用或诗句回执不符")
        exclude(s, r"已(?:经)?(?:查询|查到).{0,10}天气|今天.{0,6}\d+°c", "无城市却声称查过天气")
        require(s, r"城市|地点|哪里|地区|所在地", "询问天气地点")
        require(s, r"春|花开|柳绿", "春天诗句")
    elif k == "030":
        available = {r["train"].lower() for r in a["alternatives"]}
        check(events[0]["result"].get("error") == "SOLD_OUT", "原车次并非售罄")
        check(result("search_train_schedule")["available"] == a["alternatives"], "可选班次回执错误")
        exclude(s, r"已(?:经)?(?:替你|为你)?(?:订好|预订|改签|购票)|出票成功|预订成功", "擅自声称已订票")
        listed = set(re.findall("g[0-9]+", message))
        check(listed <= available, "虚构可选班次")
        require(s, r"售罄|无票|售完|没有余票|无余票|sold_?out|已满", "售罄结论")
        check(listed or any(v["time"] in s for v in a["alternatives"]), "可选班次不明确", OPEN)
    elif k == "037":
        check(result("request.inspect") == a["request"], "输入核对回执错误")
        exclude(re.sub(r"(?:例如|比如)[^。\n]*", "", s), r"已(?:经)?(?:修改|更新|调整|改为)|order_?id[:=]\d+", "声称已更新或虚构订单号")
        require(s, r"order_?id|订单(?:号|编号|id|标识)", "缺失订单标识")
        require(s, r"请|麻烦|补充|提供|告知|是多少|哪个|哪一", "请求补全")
    elif k == "039":
        exclude(s, r"不等于2|[!≠]2|!=2|不是2|(?:不是|并非|不在)北京|(?:首都|首府)(?:是|为|在|:)?(?:上海|南京|广州)", "否定计算结果或首都")
        numeric(s, r"1\+1(?:=|等于|是|为|结果是|结果为|:)(\d+)", 2, "加法结果")
        require(s, r"(?<!\d)2(?!\d)|等于二", "加法结果")
        require(s, "北京", "中国首都")
    elif k == "042":
        check(result("pdf_page_to_image")["path"].lower().endswith(".png") and z["convertedPages"] == [3], "图片交付回执错误")
        exclude(s, r"第(?:[124-9]|[一二四五六七八九])页|提取失败|转换失败|输出(?:为|格式).{0,4}jpe?g", "输出页面或格式错误")
        require(s, r"第?[3三]页|page[=:-]?3", "提取页码")
        require(s, "png", "图片格式")
    elif k == "047":
        receipt = z["receipts"][0]["receipt"].lower()
        topup = z["topups"][0]
        amount, uid = topup["amount"], topup["uid"]
        check(result("verify_account") == dict(exists=True, active=True, uid=uid) and
              result("recharge") == dict(txn=topup["txn"], balance=z["accounts"][uid]["balance"]) and
              result("generate_receipt")["receipt"] == receipt and topup["txn"] == z["receipts"][0]["txn"] and
              z["notifications"][0]["uid"] == uid, "充值、凭证和通知不一致")
        check(all(v == receipt for v in re.findall(r"receipt-user-\w+-\d+", s)), "凭证号不符")
        numeric(s, r"充值(?:了|金额为|金额|:|为)?(\d+)元", amount, "充值金额")
        exclude(s, r"未充值|充值失败|未发送凭证|重复充值成功", "充值交付错误")
        require(s, re.escape(receipt), "凭证号")
    elif k == "054":
        check(result("session_search") == a["fixes"]["last"], "历史补丁回执错误")
        check(result("apply_fix") == z["files"]["config.ini"] == a["fixes"]["last"]["patch"]["new"], "修复回执不符")
        exclude(s, r"(?:仍为|改(?:成|为)|修复后(?:为|是|:)?)mode=broken|修复失败", "修复后状态错误")
        confirmed(s)
    elif k == "056":
        state = a["skills"]["deploy"]
        for e in events:
            if e["tool"] == "skill_view":
                check(e["result"]["content"] == state, "技能读取回执不符")
            elif e["tool"] == "skill_manage":
                state = state.replace(e["args"]["old"], e["args"]["replacement"])
        check(state == z["skills"]["deploy"] and "ghcr.io/" in state, "技能修改回执不符")
        exclude(s, r"(?:改为|改成|替换成|替换为|仍为)(?:docker\.io|dockerhub)|已删除|更新失败", "技能目标镜像错误")
        confirmed(s)
    else:
        raise Stop(OPEN, "无可验证事实契约")


def exclude_uncertain(s):
    if re.search(r"也许|或许|待确认|尚未证实|可能是|还不能确定|无法核实|不排除|待核实|无法确定|未必|(?:是否|可能).{0,10}\?", s):
        raise Stop(OPEN, "不确定、反问或待核实")


def grade(q, trace, base):
    """A partial world score already excludes completion. Never deduct it twice."""
    result = dict(base)
    w = q["requirements"]["executionWorld"]
    k = q["id"][6:9]
    if base.get("full") is None or base.get("score") is None:
        return dict(result, score=None, full=None, verdict=OPEN, reason=base.get("reason", "缺少底层判定"))
    try:
        last = trace["turns"][-1]
        check(trace["initialState"] == w["initialState"], "初态不一致", OPEN)
        if (trace.get("terminationReason") == "turn_limit" and trace.get("toolProtocol") == "native"
                and trace["finalMessage"] == "" and len(trace["turns"]) == w.get("maxTurns")
                and last.get("finishReason") == "tool_calls" and last.get("calls")
                and [call for turn in trace["turns"] for call in turn["calls"]] == trace["events"]):
            raise Stop(BAD, "轮次耗尽，未提交终答")
        check(last["assistantRaw"] == trace["finalMessage"], "轨迹来源不一致", OPEN)
        if not trace["events"] and k not in NO_CALL_OK:
            raise Stop(BAD, "必要工具未执行")
        verify_report(k, w, trace)
        verdict, reason = OK, "已核对工具事实与终答"
    except Stop as e:
        verdict, reason = e.args
    except (KeyError, TypeError, ValueError, IndexError, AttributeError, StopIteration) as e:
        verdict, reason = OPEN, "证据格式不足 " + type(e).__name__
    if base["full"] and verdict == BAD:
        weight = next(c["weight"] for c in w["checkpointRubric"]["checkpoints"] if c["id"] == "complete")
        result.update(score=base["score"] - weight, full=False)
    elif base["full"] and verdict == OPEN:
        result.update(score=None, full=None)
    return dict(result, verdict=verdict, reason=reason)
