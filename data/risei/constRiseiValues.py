import yaml
#理性価値が固定値であるものを列挙、計算する
#const_values.yaml を丸ごと書き出すので、値は yaml でなくここに足す

LMDVALUE_1000 = 3.6 #幣1000の理性価値
EXPVALUE_1000 = 3.44448 #経験値1000(中級作戦記録)の理性価値

valueDict = {
    "合成玉":0.75,
    "スカウト券":450.0,
    "初級理性回復剤+":80.0,
    "初級SoC":18*(1-12*LMDVALUE_1000/1000),
    "中級SoC":36*(1-12*LMDVALUE_1000/1000),
    "SoC強化剤":90*(30*(1-12*LMDVALUE_1000/1000)/21),
}

valueDict["上級SoC"] = 2*valueDict["中級SoC"] + valueDict["SoC強化剤"]
valueDict["モジュールデータ"]=120*(30*(1-12*LMDVALUE_1000/1000)/21)
valueDict["純正源石"] = 135
valueDict["コーデ交換券"] = valueDict["純正源石"]*18
valueDict["SoCセルフプリンター"] = valueDict["初級SoC"]*5
valueDict["中級SoCセルフプリンター"] = valueDict["中級SoC"]*8+valueDict["初級SoC"]*5
valueDict["★6印交換券"] = valueDict["スカウト券"]*69.2
valueDict["10回スカウト券"] = valueDict["スカウト券"]*10
valueDict["10回中堅スカウト券"] = valueDict["スカウト券"]*10
valueDict["中堅スカウト券"] = valueDict["スカウト券"]
#招聘指名券はリストから好きな★6を1体選べる。ピックアップで狙った★6を引くのと同じ扱い(★6印交換券と同じ)
#69.2 = ★6が出るまでの期待値34.6連(天井込み) × ピックアップ率50%の逆数2
valueDict["中堅★6招聘指名券"] = valueDict["スカウト券"]*69.2
valueDict["感謝祭記念★6招聘指名券"] = valueDict["スカウト券"]*69.2
valueDict["★4特訓装置"] = EXPVALUE_1000*333.8 + LMDVALUE_1000*275.762
valueDict["★5特訓装置"] = EXPVALUE_1000*495 + LMDVALUE_1000*447.378
valueDict["★6特訓装置"] = EXPVALUE_1000*750 + LMDVALUE_1000*744.955
valueDict["テンニンカ指名契約"] = valueDict["スカウト券"]
valueDict["★4特訓招待状"] = 206.241*LMDVALUE_1000 + 150.2*EXPVALUE_1000 + 3*valueDict["初級SoC"] + 5*valueDict["中級SoC"] + 680 #テンニンカで簡易的に調べた数字
valueDict["★5特訓招待状"] = 371.947*LMDVALUE_1000 + 239.4*EXPVALUE_1000 + 4*valueDict["初級SoC"] + 3*valueDict["上級SoC"] + 1100
valueDict["★6特訓招待状"] = 589.841*LMDVALUE_1000 + 361.4*EXPVALUE_1000 + 5*valueDict["初級SoC"] + 4*valueDict["上級SoC"] + 1700
valueDict["18石コーデ"] = 18*valueDict["純正源石"]
valueDict["イベント10回スカウト券"] = valueDict["10回スカウト券"]
valueDict["イベントスカウト券"] = valueDict["スカウト券"]
valueDict["月パス交換資格証"] = valueDict["純正源石"]*6 + valueDict["合成玉"]*6000 + valueDict["初級理性回復剤+"]*30

valueDict["★6スキル指南集"] = 4000
valueDict["★5スキル指南集"] = 2650
valueDict["★4スキル指南集"] = 1360

valueDict["T5素材交換券"] = 300
valueDict["T4素材交換券"] = 100
valueDict["T3素材交換券"] = 35

#理性価値を付けないと決めたもの
valueDict["データ補完チップ"] = 0
valueDict["データ補完マシン"] = 0
#★6確定(指定3体のいずれか)の10連。★6が1体出るまでの期待コスト15570(=指名券31140の半分) + 残り9回分4050
valueDict["特別10回スカウト券"] = 19620

print(valueDict)

with open("data/risei/const_values.yaml","wb") as f:
    yaml.safe_dump(valueDict,f,allow_unicode=True,encoding="utf-8",sort_keys=False)