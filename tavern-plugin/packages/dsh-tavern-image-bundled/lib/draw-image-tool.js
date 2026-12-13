// DSH native tool shape, shared by the planner and local evaluation.
export const drawImageTool = {
  "name": "draw_image",
  "description": "为正文画一张插图。每张图调用一次；不需要配图就不调用。\n写哪一段之后、场景、人物与动作。画风和库内人物的外貌、常穿衣服由插件补全。库外人物保留姓名，在 appearance 写正文里这一刻可见的辨认特征。\n正文每段开头的 [n] 是段号，after 只写这个数字。\n例1（单人）：{\"after\":3,\"title\":\"午睡\",\"scene\":\"午后的教室，窗外樱花\",\"characters\":[{\"who\":\"阿青\",\"action\":\"趴在课桌上睡着，嘴角带笑\"}]}\n例2（两人互动）：{\"after\":9,\"title\":\"递过去的伞\",\"scene\":\"雨夜的车站月台，路灯昏黄\",\"shot\":\"full-body\",\"characters\":[{\"who\":\"阿青\",\"action\":\"把伞塞到对方手里，别过脸\",\"target\":\"小雨\",\"position\":\"left\"},{\"who\":\"小雨\",\"action\":\"愣住，接过伞，全身湿透\",\"position\":\"right\"}]}\n例3（背影）：{\"after\":5,\"title\":\"堤坝上的背影\",\"scene\":\"黄昏的海边堤坝\",\"characters\":[{\"who\":\"小雨\",\"action\":\"独自沿着堤坝走远\",\"back_view\":true}]}\n例4（无人风景）：{\"after\":2,\"title\":\"雪中孤灯\",\"scene\":\"大雪覆盖的山间小站，一盏孤灯\",\"shot\":\"wide\"}",
  "parameters": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "after",
      "title",
      "scene"
    ],
    "properties": {
      "after": {
        "type": "integer",
        "minimum": 1,
        "description": "图放在第几段之后：正文段首 [n] 里的数字。写这一刻画面成立的那一段，通常是描写这个动作的叙述段；不要挪到后面的对白段。"
      },
      "title": {
        "type": "string",
        "description": "这张图的标题：一个简短的画面名，几个字到十来个字，像章节小标题，点出这一刻；不复述场景描写。玩家在图库和回想里看到的就是它。"
      },
      "scene": {
        "type": "string",
        "description": "地点、时间、天气光线和环境里的关键物件，一两句话。没有人物时这里就是整张图。"
      },
      "shot": {
        "type": "string",
        "enum": [
          "close-up",
          "upper-body",
          "full-body",
          "wide"
        ],
        "description": "景别，可省：省略时插件按动作推断。close-up 只到脸，upper-body 到腰，full-body 全身，wide 远景（人小景大）。"
      },
      "characters": {
        "type": "array",
        "maxItems": 6,
        "description": "画面里的人，0 到 6 个，按从左到右写；没有人物就省略。玩家本人（正文里的「你」）只在要求里提到、或这一刻明显入镜时才写。",
        "items": {
          "type": "object",
          "additionalProperties": false,
          "required": [
            "who",
            "action"
          ],
          "properties": {
            "who": {
              "type": "string",
              "description": "已登记的用「可用人物」中的唯一姓名或别名。未登记的用正文中的姓名或角色称呼，同时填写 appearance。"
            },
            "appearance": {
              "type": "string",
              "description": "仅库外人物填写。一句正文可见的辨认特征。正文没有具体长相时，用可见的身份、衣着或轮廓；勿补写没有依据的五官。"
            },
            "action": {
              "type": "string",
              "description": "这一刻的动作和表情；衣服的临时状态（湿透、敞开）也写这里。一句话。"
            },
            "target": {
              "type": "string",
              "description": "这个人的动作直接落在画面里另一个人身上（抱、牵、递东西给、摸头、扶）时必须写，填那个人的 who；只是看着、站在旁边不写。"
            },
            "outfit": {
              "type": "string",
              "description": "可省。只在这一刻穿的不是「当前穿着」时写：人物库里这个人的服装名照抄；库里没有就写一句衣服描述。"
            },
            "visibility": {
              "type": "string",
              "enum": ["head-only"],
              "description": "可省。遮挡物或取景只露出这个人的头时才填，其他人独立处理。"
            },
            "back_view": {
              "type": "boolean",
              "description": "可省。画背影时写 true。"
            },
            "position": {
              "type": "string",
              "enum": [
                "left",
                "center",
                "right"
              ],
              "description": "可省。多人时这个人在画面哪一侧。"
            }
          }
        }
      }
    }
  }
}

export const plannedImageLayoutProperty = {
  type: 'object',
  additionalProperties: false,
  required: ['align', 'width', 'wrap'],
  description: '正文中的插图排版，独立于生成图片的分辨率，也不改 after 段号。',
  properties: {
    align: { type: 'string', enum: ['left', 'center', 'right'], description: '图片在正文栏的水平位置。' },
    width: { type: 'integer', minimum: 18, maximum: 100, description: '图片占正文栏宽度的整数百分比，不带百分号。' },
    wrap: { type: 'string', enum: ['auto', 'none', 'side', 'both'], description: 'auto：细节图，按实际正文与图高适配单侧环绕；none：独立图；side：指定左或右侧环绕；both：居中双侧环绕。' },
  },
}

export const drawImageToolWithLayout = {
  ...drawImageTool,
  description: [
    '为正文画一张插图。每张图调用一次，按段号填写 after、环境和出镜人物的动作，并填写独立的 imageLayout。画风、人物长相和常穿衣服由插件补全。',
    '先给本轮插图分清主次。和同场景旁白一起读的细节优先环绕；图后是对白或短句的补图适合约 34–48% 的独立侧排。需要驻足看的主画面可以独立宽幅居中。',
    '细节示例：{"after":3,"title":"铜钥匙","scene":"台灯下的修理台，铜钥匙在手中","imageLayout":{"align":"right","width":32,"wrap":"auto"}}',
    '全景示例：{"after":8,"title":"雾散","scene":"雾散后露出的湖畔村庄","shot":"wide","imageLayout":{"align":"center","width":82,"wrap":"none"}}',
  ].join('\n'),
  parameters: {
    ...drawImageTool.parameters,
    required: [...drawImageTool.parameters.required, 'imageLayout'],
    properties: { ...drawImageTool.parameters.properties, imageLayout: plannedImageLayoutProperty },
  },
}

// The validator and both planner transports must agree on the allowed fields.
export function drawImageToolFor({ agentLayout, plannerStrategy } = {}) {
  const tool = agentLayout ? drawImageToolWithLayout : drawImageTool
  if (plannerStrategy !== 'director') return tool
  const { characters, scene, ...properties } = tool.parameters.properties
  const member = characters.items
  return {
    ...tool,
    description: agentLayout ? tool.description : '按正文的 [n] 段号提交定格画面，一张图一次。插件补全画风与已登记人物的外貌、穿着。',
    parameters: {
      ...tool.parameters,
      properties: {
        ...properties,
        // Put the event first so small planners can describe it before filling in the setting.
        interaction: { type: 'string', description: '多人共同动作写在这里。按站位或可见特征交代各方、接触点和共享道具数量。独立动作或空景省略。' },
        composition: { type: 'string', description: '可省。镜头朝向、画面重心、前后景或遮挡。景别用 shot。' },
        scene: { ...scene, description: '只填环境短语（地点、时间、天气）。人物和动作写入专用字段。' },
        characters: {
          ...characters,
          items: { ...member, required: ['who'], properties: {
            ...member.properties,
            action: { type: 'string', description: '独立动作必填。interaction 已写清此人的动作时可省略；有独立的表情、视线或衣着变化时才补充。' },
          } },
        },
      },
    },
  }
}
