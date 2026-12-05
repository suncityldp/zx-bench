# Report calculation audit extract

A filing migration needs a machine-readable extraction of the calculation bindings actually present in one XBRL instance. Use XBRL 2.1 (Recommendation 2003-12-31, corrected errata 2013-02-20), not Calculations 1.1. The instance and its complete relevant discovered taxonomy set are below. This is an original synthetic business filing, not a real issuer's disclosure.

Return every bound summation-item calculation in the role `urn:atlas:rollup`. For each bound summation fact, identify that fact and all its contributing facts by their instance `id`. Do not return unbound calculations. Do not check whether their numerical totals agree; values and rounding are outside the requested extract.

Return one JSON object `{"bindings":[{"sumFact":"<instance id>","contributors":["<instance id>"]}]}`. Order does not matter. Each ID names the actual XML occurrence, not a taxonomy concept. A correctly empty extract is `{"bindings":[]}`. No explanation is required.

## Relevant DTS

The taxonomy namespace `urn:atlas:ledger` has numeric duration concepts `Gross`, `Rebate`, `Net`, and `PortfolioNet`, all of type `xbrli:monetaryItemType`, substitution group `xbrli:item`, nillable. `UnitReport` and `Line` are tuple concepts; their schema allows the child occurrences below, including nested `Line` tuples. All concepts and attributes appearing here are schema-valid. There are no schema defaults, dimension relationships, essence-alias relationships, imported additional calculations, or nonstandard fact-equality rules.

The following are all the effective calculation relationships in role `urn:atlas:rollup`, arcrole `http://www.xbrl.org/2003/arcrole/summation-item`:

```xml
<calculationLink xmlns="http://www.xbrl.org/2003/linkbase"
 xmlns:xlink="http://www.w3.org/1999/xlink" xlink:type="extended" xlink:role="urn:atlas:rollup">
 <loc xlink:type="locator" xlink:href="ledger.xsd#PortfolioNet" xlink:label="p"/>
 <loc xlink:type="locator" xlink:href="ledger.xsd#Net" xlink:label="n"/>
 <loc xlink:type="locator" xlink:href="ledger.xsd#Gross" xlink:label="g"/>
 <loc xlink:type="locator" xlink:href="ledger.xsd#Rebate" xlink:label="r"/>
 <calculationArc xlink:type="arc" xlink:arcrole="http://www.xbrl.org/2003/arcrole/summation-item" xlink:from="p" xlink:to="n" order="1" weight="1"/>
 <calculationArc xlink:type="arc" xlink:arcrole="http://www.xbrl.org/2003/arcrole/summation-item" xlink:from="n" xlink:to="g" order="1" weight="1"/>
 <calculationArc xlink:type="arc" xlink:arcrole="http://www.xbrl.org/2003/arcrole/summation-item" xlink:from="n" xlink:to="r" order="2" weight="-1"/>
</calculationLink>
```

## Instance

```xml
<xbrli:xbrl xmlns:xbrli="http://www.xbrl.org/2003/instance"
 xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
 xmlns:a="urn:atlas:ledger" xmlns:ccy="http://www.xbrl.org/2003/iso4217"
 xmlns:money="http://www.xbrl.org/2003/iso4217">
 <xbrli:context id="c0"><xbrli:entity><xbrli:identifier scheme="urn:atlas:entity">A17</xbrli:identifier></xbrli:entity><xbrli:period><xbrli:startDate>2025-01-01</xbrli:startDate><xbrli:endDate>2025-03-31</xbrli:endDate></xbrli:period></xbrli:context>
 <xbrli:context id="c1"><xbrli:entity><xbrli:identifier scheme="urn:atlas:entity">A17</xbrli:identifier></xbrli:entity><xbrli:period><xbrli:startDate>2025-01-01T00:00:00</xbrli:startDate><xbrli:endDate>2025-04-01T00:00:00</xbrli:endDate></xbrli:period></xbrli:context>
 <xbrli:context id="c2"><xbrli:entity><xbrli:identifier scheme="urn:atlas:entity">A18</xbrli:identifier></xbrli:entity><xbrli:period><xbrli:startDate>2025-01-01</xbrli:startDate><xbrli:endDate>2025-03-31</xbrli:endDate></xbrli:period></xbrli:context>
 <xbrli:context id="c3"><xbrli:entity><xbrli:identifier scheme="urn:atlas:entity">A17</xbrli:identifier></xbrli:entity><xbrli:period><xbrli:startDate>2025-01-01</xbrli:startDate><xbrli:endDate>2025-03-30</xbrli:endDate></xbrli:period></xbrli:context>
 <xbrli:unit id="u0"><xbrli:measure>ccy:USD</xbrli:measure></xbrli:unit>
 <xbrli:unit id="u1"><xbrli:measure>money:USD</xbrli:measure></xbrli:unit>
 <xbrli:unit id="u2"><xbrli:measure>ccy:EUR</xbrli:measure></xbrli:unit>
 <a:PortfolioNet id="f101" contextRef="c0" unitRef="u0" decimals="INF">1700</a:PortfolioNet>
 <a:UnitReport id="unitA">
  <a:Net id="f107" contextRef="c0" unitRef="u0" decimals="INF">500</a:Net>
  <a:Gross id="f113" contextRef="c1" unitRef="u1" decimals="INF">600</a:Gross>
  <a:Rebate id="f127" contextRef="c0" unitRef="u0" decimals="INF">100</a:Rebate>
  <a:Gross id="f131" contextRef="c2" unitRef="u0" decimals="INF">30</a:Gross>
  <a:Line id="lineA">
   <a:Net id="f139" contextRef="c0" unitRef="u1" decimals="INF">50</a:Net>
   <a:Gross id="f149" contextRef="c1" unitRef="u0" decimals="INF">60</a:Gross>
   <a:Rebate id="f151" contextRef="c0" unitRef="u1" decimals="INF">10</a:Rebate>
  </a:Line>
  <a:Line id="lineB">
   <a:Net id="f157" contextRef="c0" unitRef="u0" decimals="INF">500</a:Net>
   <a:Gross id="f163" contextRef="c0" unitRef="u0" decimals="INF">600</a:Gross>
   <a:Gross id="f167" contextRef="c1" unitRef="u1" decimals="INF">601</a:Gross>
   <a:Rebate id="f173" contextRef="c0" unitRef="u0" decimals="INF">100</a:Rebate>
  </a:Line>
 </a:UnitReport>
 <a:UnitReport id="unitB">
  <a:Net id="f179" contextRef="c0" unitRef="u0" decimals="INF">180</a:Net>
  <a:Gross id="f181" contextRef="c0" unitRef="u0" decimals="INF">100</a:Gross>
  <a:Rebate id="f191" contextRef="c0" unitRef="u0" xsi:nil="true"/>
  <a:Line id="lineC">
   <a:Gross id="f193" contextRef="c0" unitRef="u1" decimals="INF">80</a:Gross>
   <a:Rebate id="f197" contextRef="c1" unitRef="u0" decimals="INF">5</a:Rebate>
  </a:Line>
  <a:Line id="lineD">
   <a:Net id="f199" contextRef="c0" unitRef="u0" xsi:nil="true"/>
   <a:Gross id="f211" contextRef="c1" unitRef="u1" decimals="INF">20</a:Gross>
   <a:Rebate id="f223" contextRef="c0" unitRef="u0" decimals="INF">15</a:Rebate>
  </a:Line>
  <a:PortfolioNet id="f227" contextRef="c0" unitRef="u1" decimals="INF">180</a:PortfolioNet>
 </a:UnitReport>
 <a:UnitReport id="unitC">
  <a:Net id="f229" contextRef="c3" unitRef="u0" decimals="INF">0</a:Net>
  <a:Gross id="f233" contextRef="c0" unitRef="u0" decimals="INF">20</a:Gross>
 </a:UnitReport>
 <a:UnitReport id="unitD">
  <a:Net id="f239" contextRef="c0" unitRef="u2" decimals="INF">90</a:Net>
  <a:Gross id="f241" contextRef="c0" unitRef="u2" decimals="INF">100</a:Gross>
  <a:Rebate id="f251" contextRef="c1" unitRef="u2" decimals="INF">10</a:Rebate>
 </a:UnitReport>
 <a:Net id="f257" contextRef="c1" unitRef="u1" decimals="INF">500</a:Net>
</xbrli:xbrl>
```
