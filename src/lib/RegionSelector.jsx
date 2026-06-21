import { useState } from 'react'

export const REGIONS = {
  '全国': [],
  '北京': ['东城','西城','朝阳','海淀','丰台','通州','大兴','昌平','顺义'],
  '上海': ['浦东','黄浦','徐汇','静安','长宁','杨浦','虹口','闵行','宝山'],
  '广东': ['广州','深圳','东莞','佛山','珠海','中山','惠州','汕头','江门','湛江','茂名','肇庆'],
  '江苏': ['南京','苏州','无锡','常州','南通','徐州','扬州','镇江','盐城','泰州'],
  '浙江': ['杭州','宁波','温州','嘉兴','湖州','绍兴','金华','台州','舟山'],
  '山东': ['济南','青岛','烟台','潍坊','临沂','淄博','威海','济宁','泰安','德州'],
  '河南': ['郑州','洛阳','开封','南阳','许昌','新乡','周口','商丘','安阳'],
  '四川': ['成都','绵阳','德阳','宜宾','泸州','南充','达州','乐山','广元'],
  '湖北': ['武汉','宜昌','襄阳','荆州','黄石','十堰','孝感','鄂州','黄冈'],
  '湖南': ['长沙','株洲','湘潭','衡阳','岳阳','常德','郴州','怀化','永州'],
  '福建': ['福州','厦门','泉州','漳州','莆田','龙岩','三明','南平'],
  '安徽': ['合肥','芜湖','蚌埠','马鞍山','安庆','黄山','滁州','阜阳','宿州'],
  '河北': ['石家庄','唐山','保定','邯郸','廊坊','沧州','邢台','承德','秦皇岛'],
  '辽宁': ['沈阳','大连','鞍山','抚顺','锦州','营口','盘锦','丹东','朝阳'],
  '陕西': ['西安','咸阳','宝鸡','渭南','汉中','延安','榆林','安康','商洛'],
  '重庆': ['渝中','江北','南岸','九龙坡','沙坪坝','渝北','巴南','涪陵','万州'],
  '江西': ['南昌','赣州','九江','宜春','上饶','吉安','抚州','景德镇','萍乡'],
  '广西': ['南宁','柳州','桂林','北海','玉林','梧州','百色','钦州','贵港'],
  '云南': ['昆明','大理','丽江','曲靖','玉溪','红河','西双版纳','腾冲'],
  '贵州': ['贵阳','遵义','毕节','六盘水','安顺','铜仁','黔东南','黔南'],
  '山西': ['太原','大同','运城','临汾','长治','晋中','阳泉','忻州','吕梁'],
  '吉林': ['长春','吉林','延边','四平','通化','松原','白城','辽源','白山'],
  '黑龙江': ['哈尔滨','齐齐哈尔','牡丹江','大庆','佳木斯','绥化','鸡西','鹤岗','黑河'],
  '甘肃': ['兰州','天水','白银','庆阳','平凉','酒泉','敦煌','张掖','嘉峪关'],
  '内蒙古': ['呼和浩特','包头','鄂尔多斯','赤峰','通辽','呼伦贝尔','乌兰察布','巴彦淖尔'],
  '新疆': ['乌鲁木齐','克拉玛依','伊犁','昌吉','库尔勒','阿克苏','喀什','和田','石河子'],
  '海南': ['海口','三亚','儋州','琼海','文昌','万宁','东方','五指山','三沙'],
  '宁夏': ['银川','石嘴山','吴忠','固原','中卫'],
  '青海': ['西宁','海东','格尔木','德令哈','玉树'],
  '西藏': ['拉萨','日喀则','昌都','林芝','山南','那曲','阿里'],
}

export const PROVINCES = Object.keys(REGIONS)

export default function RegionSelector({ selected, onChange }) {
  const [expandedProvince, setExpandedProvince] = useState(null)

  const toggleProvince = (prov) => {
    if (prov === '全国') return onChange(['全国'])
    if (expandedProvince === prov) { setExpandedProvince(null); return }
    setExpandedProvince(prov)
  }

  const toggleCity = (prov, city) => {
    const key = `${prov}-${city}`
    const hasIt = selected.includes(key)
    const next = hasIt ? selected.filter(s => s !== key) : [...selected.filter(s => s !== '全国'), key]
    onChange(next.length ? next : ['全国'])
  }

  const provinceSelected = (prov) => {
    if (selected.includes('全国')) return true
    return REGIONS[prov]?.some(c => selected.includes(`${prov}-${c}`)) || false
  }

  return (
    <div className="max-h-48 overflow-y-auto space-y-1">
      {PROVINCES.map(prov => {
        const hasCities = REGIONS[prov].length > 0
        const isExpanded = expandedProvince === prov
        const isNational = prov === '全国' && selected.includes('全国')
        return (
          <div key={prov}>
            <button
              onClick={() => hasCities ? toggleProvince(prov) : toggleProvince(prov)}
              className={`w-full text-left text-xs px-2 py-1.5 rounded transition-colors flex items-center justify-between ${
                (isNational || (!hasCities && provinceSelected(prov))) ? 'bg-blue-500 text-white' : provinceSelected(prov) ? 'bg-blue-100 text-blue-700' : 'hover:bg-gray-100 text-gray-600'
              }`}
            >
              <span>{prov}{hasCities ? ` (${REGIONS[prov].length}市)` : ''}</span>
              {hasCities && <span className="text-[10px]">{isExpanded ? '▲' : '▼'}</span>}
            </button>
            {isExpanded && hasCities && (
              <div className="ml-3 flex flex-wrap gap-1 mt-1">
                {REGIONS[prov].map(city => {
                  const key = `${prov}-${city}`
                  const sel = selected.includes(key)
                  return (
                    <button key={city} onClick={() => toggleCity(prov, city)}
                      className={`text-[11px] px-2 py-0.5 rounded-full border transition-colors ${
                        sel ? 'bg-blue-500 text-white border-blue-500' : 'bg-white text-gray-500 border-gray-200 hover:border-blue-300'
                      }`}>{city}</button>
                  )
                })}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
