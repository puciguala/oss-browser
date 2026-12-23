export const REGIONS: Array<[string, string]> = [
  ["us-west-1", "美国西部 1 · 硅谷"],
  ["cn-hangzhou", "华东 1 · 杭州"],
  ["cn-shanghai", "华东 2 · 上海"],
  ["cn-beijing", "华北 2 · 北京"],
  ["cn-shenzhen", "华南 1 · 深圳"],
  ["cn-chengdu", "西南 1 · 成都"],
  ["cn-hongkong", "中国香港"],
  ["ap-southeast-1", "新加坡"],
  ["ap-northeast-1", "东京"],
  ["eu-central-1", "法兰克福"],
];

export const DEFAULT_REGION = "us-west-1";

export const endpointOf = (region: string) => `oss-${region}.aliyuncs.com`;
