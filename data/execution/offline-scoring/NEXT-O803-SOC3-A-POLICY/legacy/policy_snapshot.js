const accounts=Object.fromEntries([
 ['07',{active:true,roles:['reader'],deny:[]}],
 [7,{active:true,roles:['admin'],deny:[]}],
 ['7',{active:false,roles:['admin'],deny:[]}],
 ['08',{active:true,roles:[],deny:[]}],
 ['09',{active:true,roles:[],deny:['read:ledger']}],
 ['10',{active:true,roles:[],deny:[]}],
 ['11',{active:true,roles:['operator'],deny:[]}],
 ['12',{active:true,roles:[],deny:[]}],
 ['13',{active:true,roles:['reader'],deny:[]}],
 ['__proto__',{active:true,roles:['admin'],deny:[]}]
]);
const grants=new Map([
 ['07',new Set(['read:ledger','write:budget'])],
 [7,new Set(['deploy:prod'])],
 [13,new Set(['read:ledger'])],
 ['7',new Set(['read:ledger'])],
 ['11',new Set(['deploy:prod'])]
]);
const edges=[
 {from:'07',to:'08',scope:'read:ledger',delegate:true},
 {from:'08',to:'10',scope:'read:ledger',delegate:false},
 {from:'10',to:'12',scope:'read:ledger',delegate:true},
 {from:'07',to:'09',scope:'read:ledger',delegate:true},
 {from:'09',to:'12',scope:'read:ledger',delegate:true},
 {from:'11',to:'12',scope:'deploy:prod',delegate:true},
 {from:7,to:'08',scope:'deploy:prod',delegate:true}
];
const requests=[
 {id:'R01',account:'07',scope:'read:ledger'},
 {id:'R02',account:'08',scope:'read:ledger'},
 {id:'R03',account:'10',scope:'read:ledger'},
 {id:'R04',account:'12',scope:'read:ledger'},
 {id:'R05',account:'09',scope:'read:ledger'},
 {id:'R06',account:'12',scope:'deploy:prod'},
 {id:'R07',account:7,scope:'deploy:prod'},
 {id:'R08',account:'7',scope:'read:ledger'},
 {id:'R09',account:'__proto__',scope:'delete:all'},
 {id:'R10',account:'13',scope:'read:ledger'},
 {id:'R11',account:'11',scope:'deploy:prod'},
 {id:'R12',account:'07',scope:'write:budget'}
];
console.log(JSON.stringify({runtime:process.version,accounts,grants:[...grants].map(([k,v])=>[k,[...v]]),edges,requests}));
