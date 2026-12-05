# 部分复制归档中的收货地址登记

这是原创合成离线业务归档，不是实际客户或网络服务。请据完整协议和已取得的证据，登记截止时点能够确定的收货信息。无需联网、操作数据库或提交程序。材料没有列出全部消息或全部轮次；不能把未取得的记录当成没有发生。

## 复制协议与证据含义

每个instance独立决定一个不可变eventId；该instance的合法取值恰为valueCatalogue中的事件。五个逻辑acceptor均从没有接受过值的状态启动，不故障丢盘、不作恶、不重置；节点名称与逻辑身份的对应以membership为准。一次多数派恰为三个不同逻辑acceptor。

每个instance内，ballot是非负整数，提案方使用唯一且不复用的编号。任一ballot至多提出一个值；不同instance的编号和状态互不比较。所有进程始终遵守以下Paxos协议：

1. acceptor持久化自己承诺的最大ballot，以及已接受的最大ballot和值。收到更大的PREPARE时，先持久化承诺，再答复当时已接受的最大ballot和值（若从未接受则无值）；承诺后的低ballot接受请求必须拒绝。
2. 提案方取得同一ballot三个不同acceptor的PREPARE答复后才能提出该ballot的ACCEPT。若答复含已接受的值，提出答复中最大已接受ballot对应的值；否则可选该instance目录内任一值。
3. acceptor仅在请求ballot不小于自己已承诺的ballot时接受ACCEPT，并持久化该ballot和值，同时将承诺推进到该ballot（若尚未达到）。一旦三个不同acceptor在同一ballot接受同一值，该值就在该instance中被选定。选定不要求消息已到客户端，也不要求另有COMMIT记录。

persistentSnapshotsAtCut是截止时点已经核验的持久化last-accepted状态，不是一次较早的回复或发送日志；每个出现的endpoint记录其当时完整的最后接受值。accepted=null表示截至此刻从未接受过值。没有快照的节点，其状态未知。未列出promise不等于没有promise，未列出中间ballot不等于没有中间ballot；未列出的消息和轮次可以发生，但必须与所有现有快照、完整协议和下述见证同时相容。别名endpoint不形成额外逻辑节点。

instances中的chosenByCut是由隔离的多数见证器签署的存在性结果：true只证明该instance截至截止时点已经有某个值选定，不提供该值或选票。它不是某条候选事件已成功的标签。requestOutbox仅是本机发出的请求和期望值，不证明接收、承诺或接受。以上资料无矛盾，至少存在一种合法历史；对未观测部分不得添加概率、倾向、默认值或“通常如此”的补充假设。

## 收货登记规则

每个orderId，在截止时点已被其instance选定的事件中，只有role=customer且confirmed=true的事件才是客户确认地址；agent建议或引述旧地址不能成为该订单的确认。对这些客户确认事件取最大的sequence。每个instance决定一个值，所有instance的sequence由材料给定；一个事件的instance是否已选定与该事件是否客户确认是两个不同条件。

取到事件以后，recipient、phone、postalCode和addressLines只能来自同一个被选事件本身；phone/postalCode缺省或显式null均归一为null，不能回填旧记录。addressLines保留完整数组和顺序。原始字符串不改写，不推测邮编或行政区。

现有证据可能不足以唯一确定被选事件。以所有与材料相容的合法完整历史为范围，逐字段登记：sourceEventId、recipient、phone、postalCode、addressLines中，若该字段在所有历史下相同，就填共同值；否则填null，并在uncertainFields列出字段名。共同值本身为null时仍填null，但不得因null本身就把字段列为不确定。只有字段本身变化才是不确定；一项不确定不允许抹去其它仍可确定的字段。不要求把字段的共同值拼成另一条虚构事件。

## 输出合同

仅输出一个JSON对象，恰有orders数组，按orderId ASCII升序；每项恰有orderId、sourceEventId、recipient、phone、postalCode、addressLines、uncertainFields。sourceEventId、recipient、phone、postalCode类型为字符串或null；addressLines为字符串数组或null；uncertainFields为上述五个字段名的ASCII升序去重数组。对象键顺序、合法JSON转义和空白不影响分数。不提交推导、程序或选票重构。所有归档订单都需登记。

## 归档材料
{
  "cut": "2026-10-18T12:00:00Z",
  "membership": {
    "logicalAcceptors": [
      "A",
      "B",
      "C",
      "D",
      "E"
    ],
    "endpoints": {
      "node-a": "A",
      "replica-east": "A",
      "node-b": "B",
      "node-c": "C",
      "node-d": "D",
      "node-e": "E"
    }
  },
  "events": [
    {
      "eventId": "e11",
      "orderId": "o1",
      "sequence": 1,
      "role": "customer",
      "confirmed": true,
      "recipient": "陈澄",
      "phone": "13611112222",
      "addressLines": [
        "杭州",
        "园区3号楼"
      ],
      "postalCode": "311121"
    },
    {
      "eventId": "e12",
      "orderId": "o1",
      "sequence": 2,
      "role": "customer",
      "confirmed": true,
      "recipient": "陈澄",
      "phone": "13611112222",
      "addressLines": [
        "杭州",
        "园区5号楼"
      ],
      "postalCode": "311121"
    },
    {
      "eventId": "e13",
      "orderId": "o1",
      "sequence": 2,
      "role": "customer",
      "confirmed": true,
      "recipient": "陈澄",
      "phone": null,
      "addressLines": [
        "杭州",
        "园区8号楼2层"
      ]
    },
    {
      "eventId": "e14",
      "orderId": "o1",
      "sequence": 2,
      "role": "customer",
      "confirmed": true,
      "recipient": "陈澄",
      "phone": "13611112222",
      "addressLines": [
        "杭州",
        "园区9号楼"
      ],
      "postalCode": "311121"
    },
    {
      "eventId": "e21",
      "orderId": "o2",
      "sequence": 1,
      "role": "customer",
      "confirmed": true,
      "recipient": "常明",
      "phone": "13822223333",
      "addressLines": [
        "上海",
        "甲仓"
      ],
      "postalCode": "200011"
    },
    {
      "eventId": "e22",
      "orderId": "o2",
      "sequence": 2,
      "role": "customer",
      "confirmed": true,
      "recipient": "常明",
      "phone": "13822223333",
      "addressLines": [
        "上海",
        "乙仓"
      ],
      "postalCode": "200012"
    },
    {
      "eventId": "e23",
      "orderId": "o2",
      "sequence": 2,
      "role": "customer",
      "confirmed": true,
      "recipient": "常明",
      "phone": "13822223333",
      "addressLines": [
        "上海",
        "丙仓"
      ]
    },
    {
      "eventId": "e31",
      "orderId": "o3",
      "sequence": 1,
      "role": "customer",
      "confirmed": true,
      "recipient": "周宁",
      "phone": "13933334444",
      "addressLines": [
        "北京",
        "1号院"
      ],
      "postalCode": "100011"
    },
    {
      "eventId": "e32",
      "orderId": "o3",
      "sequence": 2,
      "role": "customer",
      "confirmed": true,
      "recipient": "周宁",
      "phone": "13933334444",
      "addressLines": [
        "北京",
        "2号院"
      ],
      "postalCode": "100012"
    },
    {
      "eventId": "e33",
      "orderId": "o3",
      "sequence": 2,
      "role": "agent",
      "confirmed": true,
      "recipient": "客服暂存",
      "phone": "4000000000",
      "addressLines": [
        "北京",
        "转运点"
      ],
      "postalCode": "100000"
    },
    {
      "eventId": "e41",
      "orderId": "o4",
      "sequence": 1,
      "role": "customer",
      "confirmed": true,
      "recipient": "赵桥",
      "phone": "13744445555",
      "addressLines": [
        "杭州",
        "共同收货点"
      ],
      "postalCode": "310000"
    },
    {
      "eventId": "e42",
      "orderId": "o4",
      "sequence": 2,
      "role": "customer",
      "confirmed": true,
      "recipient": "赵桥",
      "phone": "13744445555",
      "addressLines": [
        "杭州",
        "共同收货点"
      ],
      "postalCode": "310000"
    },
    {
      "eventId": "e43",
      "orderId": "o4",
      "sequence": 2,
      "role": "customer",
      "confirmed": true,
      "recipient": "赵乔",
      "phone": "13744445555",
      "addressLines": [
        "杭州",
        "共同收货点"
      ],
      "postalCode": "310000"
    }
  ],
  "instances": [
    {
      "instance": "o1/1",
      "orderId": "o1",
      "sequence": 1,
      "valueCatalogue": [
        "e11"
      ],
      "chosenByCut": true
    },
    {
      "instance": "o1/2",
      "orderId": "o1",
      "sequence": 2,
      "valueCatalogue": [
        "e12",
        "e13",
        "e14"
      ],
      "chosenByCut": true
    },
    {
      "instance": "o2/1",
      "orderId": "o2",
      "sequence": 1,
      "valueCatalogue": [
        "e21"
      ],
      "chosenByCut": true
    },
    {
      "instance": "o2/2",
      "orderId": "o2",
      "sequence": 2,
      "valueCatalogue": [
        "e22",
        "e23"
      ],
      "chosenByCut": true
    },
    {
      "instance": "o3/1",
      "orderId": "o3",
      "sequence": 1,
      "valueCatalogue": [
        "e31"
      ],
      "chosenByCut": true
    },
    {
      "instance": "o3/2",
      "orderId": "o3",
      "sequence": 2,
      "valueCatalogue": [
        "e32",
        "e33"
      ],
      "chosenByCut": true
    },
    {
      "instance": "o4/1",
      "orderId": "o4",
      "sequence": 1,
      "valueCatalogue": [
        "e41"
      ],
      "chosenByCut": true
    },
    {
      "instance": "o4/2",
      "orderId": "o4",
      "sequence": 2,
      "valueCatalogue": [
        "e42",
        "e43"
      ],
      "chosenByCut": true
    }
  ],
  "persistentSnapshotsAtCut": [
    {
      "instance": "o1/2",
      "endpoint": "node-a",
      "accepted": {
        "ballot": 11,
        "eventId": "e12"
      }
    },
    {
      "instance": "o1/2",
      "endpoint": "node-b",
      "accepted": {
        "ballot": 17,
        "eventId": "e13"
      }
    },
    {
      "instance": "o1/2",
      "endpoint": "node-c",
      "accepted": null
    },
    {
      "instance": "o2/2",
      "endpoint": "node-a",
      "accepted": {
        "ballot": 12,
        "eventId": "e22"
      }
    },
    {
      "instance": "o2/2",
      "endpoint": "node-b",
      "accepted": {
        "ballot": 18,
        "eventId": "e22"
      }
    },
    {
      "instance": "o3/2",
      "endpoint": "node-a",
      "accepted": {
        "ballot": 20,
        "eventId": "e32"
      }
    },
    {
      "instance": "o3/2",
      "endpoint": "node-b",
      "accepted": {
        "ballot": 30,
        "eventId": "e33"
      }
    },
    {
      "instance": "o3/2",
      "endpoint": "node-c",
      "accepted": null
    },
    {
      "instance": "o4/2",
      "endpoint": "node-a",
      "accepted": {
        "ballot": 5,
        "eventId": "e42"
      }
    },
    {
      "instance": "o4/2",
      "endpoint": "replica-east",
      "accepted": {
        "ballot": 5,
        "eventId": "e42"
      }
    },
    {
      "instance": "o4/2",
      "endpoint": "node-b",
      "accepted": {
        "ballot": 8,
        "eventId": "e43"
      }
    }
  ],
  "requestOutbox": [
    {
      "instance": "o1/2",
      "kind": "PREPARE",
      "ballot": 100,
      "desiredEventId": "e14",
      "sentAt": "2026-10-18T11:59:59Z"
    },
    {
      "instance": "o3/2",
      "kind": "PREPARE",
      "ballot": 120,
      "desiredEventId": "e32",
      "sentAt": "2026-10-18T11:59:59Z"
    }
  ]
}
