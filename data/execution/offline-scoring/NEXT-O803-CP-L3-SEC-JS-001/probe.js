let getterCalls=0;
function setup(id){
  let root={};let path='a.b';let value=7;
  switch(id){
    case 'normal-create':break;
    case 'blocked-proto':path='__proto__.danger';break;
    case 'blocked-constructor':path='constructor.prototype.danger';break;
    case 'blocked-nested-constructor':path='a.constructor.x';break;
    case 'inherited-shadow':path='toString.ok';break;
    case 'own-accessor':Object.defineProperty(root,'a',{get(){getterCalls++;return {};},configurable:true});break;
    case 'leaf-accessor':Object.defineProperty(root,'a',{value:{},writable:true});Object.defineProperty(root.a,'b',{set(v){getterCalls++;}});break;
    case 'sealed-root':Object.preventExtensions(root);break;
    case 'frozen-leaf':root.a={};Object.defineProperty(root.a,'b',{value:3,writable:false,enumerable:true,configurable:false});break;
    case 'same-frozen-leaf':root.a={};Object.defineProperty(root.a,'b',{value:7,writable:false,enumerable:true,configurable:false});break;
    case 'primitive-replace':root.a='old';break;
    case 'array-replace':root.a=[1,2];break;
    case 'literal-dot':path=['a.b','c'];break;
    case 'null-prototype':root=Object.create(null);break;
    case 'empty-segment':path='a..c';break;
    case 'nonwritable-branch':Object.defineProperty(root,'a',{value:2,writable:false,configurable:true});break;
    case 'nan-identical':root.a={};Object.defineProperty(root.a,'b',{value:NaN,writable:false});value=NaN;break;
    case 'negative-zero-different':root.a={};Object.defineProperty(root.a,'b',{value:-0,writable:false});value=0;break;
    default:throw Error('unknown case');
  }
  return {root,path,value};
}
function val(x,depth=0){
  if(typeof x==='number')return Number.isNaN(x)?'NaN':Object.is(x,-0)?'-0':x;
  if(x===null||typeof x!=='object')return x;
  if(depth>5)return 'depth';
  const props={};
  for(const key of Object.getOwnPropertyNames(x).sort()){
    const d=Object.getOwnPropertyDescriptor(x,key);
    props[key]=('value' in d)?{kind:'data',value:val(d.value,depth+1),writable:d.writable,
                                  enumerable:d.enumerable,configurable:d.configurable}
                               :{kind:'accessor',enumerable:d.enumerable,configurable:d.configurable};
  }
  return {nullProto:Object.getPrototypeOf(x)===null,extensible:Object.isExtensible(x),props};
}
function observe_case(id){
  getterCalls=0;
  const {root,path,value}=setup(id);
  let result='accepted';let sameRoot=false;
  try{sameRoot=(setDeep(root,path,value)===root);}catch(e){result=e.name;}
  return {result,sameRoot,getterCalls,after:val(root)};
}
