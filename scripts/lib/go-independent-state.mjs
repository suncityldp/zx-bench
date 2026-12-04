// Independent audit oracle: top-down coordinate maps and whole-board union-find.
// Deliberately imports no production Go rules, coordinates, or scoring helpers.
export const INDEPENDENT_GO_VERSION = 'go-map-union-find-psk-v1';
const columns = 'ABCDEFGHJ';
export const independentCoordinates = [...Array(9)].flatMap((_, r) => [...columns].map(c => `${c}${9-r}`));
const valid = c => typeof c === 'string' && /^[A-HJ][1-9]$/.test(c);
const neighbors = c => {
  const x=columns.indexOf(c[0]), y=Number(c[1]);
  return [x>0?`${columns[x-1]}${y}`:null,x<8?`${columns[x+1]}${y}`:null,
    y>1?`${c[0]}${y-1}`:null,y<9?`${c[0]}${y+1}`:null].filter(Boolean);
};
const signature = board => independentCoordinates.map(c => board.get(c)??'.').join('');
function groups(board) {
  const parent=new Map([...board.keys()].map(c=>[c,c]));
  const root=c=> { while(parent.get(c)!==c)c=parent.get(c); return c; };
  for(const [c,color] of board) for(const n of neighbors(c)) if(board.get(n)===color) parent.set(root(c),root(n));
  const result=new Map();
  for(const [c,color] of board) {
    const r=root(c); if(!result.has(r))result.set(r,{color,stones:[],liberties:new Set()});
    const g=result.get(r);g.stones.push(c);for(const n of neighbors(c))if(!board.has(n))g.liberties.add(n);
  }
  return [...result.values()];
}
export class IndependentGoState {
  constructor(position) {
    const rules={ko:'POSITIONAL',scoring:'AREA',tax:'NONE',suicide:false,hasButton:false,whiteHandicapBonus:'0',friendlyPassOk:true};
    if(position.boardSize!==9||position.komi!==7.5||position.rulesetId!=='zxbench-area-psk-v1'
      ||Object.keys(position.rules??{}).length!==Object.keys(rules).length
      ||Object.entries(rules).some(([k,v])=>position.rules[k]!==v)||!['B','W'].includes(position.initialPlayer))throw Error('ORACLE_RULE_CONTRACT');
    this.board=new Map();this.player=position.initialPlayer;this.captures={byBlack:0,byWhite:0};this.passes=0;
    for(const [color,c] of position.initialStones) {
      if(!['B','W'].includes(color)||!valid(c)||this.board.has(c))throw Error('ORACLE_SETUP');
      this.board.set(c,color);
    }
    if(groups(this.board).some(g=>!g.liberties.size))throw Error('ORACLE_SETUP_LIBERTIES');
    this.seen=new Set([signature(this.board)]);
    for(const [color,c] of position.moves)if(!this.play(c,color).legal)throw Error('ORACLE_HISTORY');
  }
  analyze(move,color=this.player) {
    if(!['B','W'].includes(color))return {legal:false,reason:'INVALID_COLOR'};
    if(color!==this.player)return {legal:false,reason:'WRONG_PLAYER'};
    if(this.passes>=2)return {legal:false,reason:'GAME_ENDED'};
    if(move==='pass')return {legal:true,captured:0,next:new Map(this.board)};
    if(!valid(move))return {legal:false,reason:'INVALID_COORDINATE'};
    if(this.board.has(move))return {legal:false,reason:'OCCUPIED'};
    const next=new Map(this.board);next.set(move,color);let captured=0;
    for(const g of groups(next))if(g.color!==color&&!g.liberties.size) {
      captured+=g.stones.length;for(const c of g.stones)next.delete(c);
    }
    if(groups(next).find(g=>g.stones.includes(move)).liberties.size===0)return {legal:false,reason:'SUICIDE'};
    if(this.seen.has(signature(next)))return {legal:false,reason:'SUPERKO'};
    return {legal:true,captured,next};
  }
  play(move,color=this.player) {
    const result=this.analyze(move,color);if(!result.legal)return result;
    this.board=result.next;this.seen.add(signature(this.board));this.passes=move==='pass'?this.passes+1:0;
    this.captures[color==='B'?'byBlack':'byWhite']+=result.captured;this.player=color==='B'?'W':'B';
    return {legal:true,captured:result.captured};
  }
  answer(probes) {
    const text=signature(this.board);
    return {board:[...Array(9)].map((_,r)=>text.slice(r*9,r*9+9)),captures:{...this.captures},toMove:this.player,
      legality:probes.map(move=>({move,legal:this.analyze(move).legal}))};
  }
}
