package main
import (
    "context"
    "encoding/json"
    "errors"
    "fmt"
    "os"
    "sort"
    "strconv"
    "sync"
    "sync/atomic"
    "time"
)
var e0=errors.New("zero")
var e1=errors.New("one")
var e2=errors.New("two")
var e3=errors.New("three")
func errorID(e error) string {
    switch e {case nil:return "";case e0:return "E0";case e1:return "E1";case e2:return "E2";case e3:return "E3";case context.Canceled:return "canceled";default:return "other"}
}
func rows(results []Result) []any {
    output:=make([]any,0,len(results))
    for _,r:=range results {output=append(output,[]any{r.Index,r.Value,errorID(r.Err)})}
    return output
}
func collect(ch <-chan Result) ([]Result,bool) {
    result:=make([]Result,0)
    timer:=time.NewTimer(5*time.Second);defer timer.Stop()
    for {select {case r,ok:=<-ch:if !ok{return result,true};result=append(result,r);case <-timer.C:return result,false}}
}
func wait(ch <-chan struct{}) bool {select {case <-ch:return true;case <-time.After(2*time.Second):return false}}
func entered(ch <-chan int,n int) bool {
    timer:=time.NewTimer(2*time.Second);defer timer.Stop()
    for k:=0;k<n;k++ {select {case <-ch:case <-timer.C:return false}}
    return true
}
func closed(ch <-chan struct{}) bool {select {case <-ch:return true;default:return false}}
func pack(ch <-chan Result) map[string]any {
    r,ok:=collect(ch);if !ok{return map[string]any{"probeTimedOut":true}}
    return map[string]any{"rows":rows(r)}
}
func run(i int) any {
    if i==0 || i==1 {
        n:=64;if i==1{n=0}
        ch:=make(chan int);returned:=make(chan struct{})
        go func(){printAll(n,ch);close(returned)}()
        values:=make([]int,0)
        timer:=time.NewTimer(5*time.Second);defer timer.Stop()
        for {select {case v,ok:=<-ch:
            if !ok {sort.Ints(values);return map[string]any{"printed":values,"returned":wait(returned)}}
            values=append(values,v)
        case <-timer.C:return map[string]any{"probeTimedOut":true}}}
    }
    if i==2 {
        ch:=MapOrdered(context.Background(),[]int{7,11,13,17,19},2,func(c context.Context,i,v int)(int,error){return 3*v+i,nil})
        result:=pack(ch);result["unbuffered"]=cap(ch)==0;return result
    }
    if i==3 {
        release:=make(chan struct{})
        ch:=MapOrdered(context.Background(),[]int{2,3,5,7,11,13,17},3,func(c context.Context,i,v int)(int,error){
            if i==0 {select {case <-release:case <-c.Done():return 0,c.Err()}}
            if i==2 {close(release)}
            return v*10+i,nil
        })
        return pack(ch)
    }
    if i==4 {
        return pack(MapOrdered(context.Background(),[]int{5,5,5,5},3,func(c context.Context,i,v int)(int,error){return i*10+v,nil}))
    }
    if i==5 {
        values:=[]int{3,5,7};release:=make(chan struct{})
        ch:=MapOrdered(context.Background(),values,2,func(c context.Context,i,v int)(int,error){
            select {case <-release:case <-c.Done():return 0,c.Err()};return 2*v+i,nil
        })
        values[0]=300;values[1]=500;values[2]=700;close(release)
        result:=pack(ch);result["callerValues"]=values;return result
    }
    if i==6 {
        started:=make(chan int,32);release:=make(chan struct{});var lock sync.Mutex
        beforeRead:=true;beforeMax:=-1
        values:=make([]int,12);for n:=range values{values[n]=n+1}
        ch:=MapOrdered(context.Background(),values,3,func(c context.Context,i,v int)(int,error){
            lock.Lock();if beforeRead&&i>beforeMax{beforeMax=i};lock.Unlock();started<-i
            if i==0 {select {case <-release:case <-c.Done():return 0,c.Err()}}
            return v,nil
        })
        if !entered(started,3){return map[string]any{"probeTimedOut":true}}
        lock.Lock();bounded:=beforeMax<=2;beforeRead=false;lock.Unlock();close(release)
        result:=pack(ch);result["initialWindowBounded"]=bounded;return result
    }
    if i==7 {
        parent:=context.Background();seen3:=make(chan struct{});release1:=make(chan struct{})
        var active int32;var once sync.Once;var child <-chan struct{}
        ch:=MapOrdered(parent,[]int{0,1,2,3,4,5},4,func(c context.Context,i,v int)(int,error){
            atomic.AddInt32(&active,1);defer atomic.AddInt32(&active,-1);once.Do(func(){child=c.Done()})
            if i==3 {close(seen3);return 333,e3}
            if i==1 {select {case <-release1:return 111,e1;case <-c.Done():return 0,c.Err()}}
            return 100+i,nil
        })
        if !wait(seen3){return map[string]any{"probeTimedOut":true}}
        var first Result;var ok bool
        select {case first,ok=<-ch:case <-time.After(2*time.Second):return map[string]any{"probeTimedOut":true}}
        close(release1)
        rest,finished:=collect(ch);if !finished{return map[string]any{"probeTimedOut":true}}
        all:=make([]Result,0);if ok{all=append(all,first)};all=append(all,rest...)
        return map[string]any{"rows":rows(all),"active":atomic.LoadInt32(&active),"childClosed":closed(child),"parentHealthy":parent.Err()==nil}
    }
    if i==8 {
        seen2:=make(chan struct{})
        return pack(MapOrdered(context.Background(),[]int{0,1,2,3,4,5},3,func(c context.Context,i,v int)(int,error){
            if i==2 {close(seen2);return 222,e2}
            if i==0 {select {case <-seen2:case <-c.Done():return 0,c.Err()}}
            return 200+i,nil
        }))
    }
    if i==9 {
        allStarted:=make(chan struct{});var count,active int32
        ch:=MapOrdered(context.Background(),[]int{0,1,2,3,4,5,6,7},4,func(c context.Context,i,v int)(int,error){
            atomic.AddInt32(&active,1);defer atomic.AddInt32(&active,-1)
            if atomic.AddInt32(&count,1)==4 {close(allStarted)}
            if i==0 {select {case <-allStarted:return 999,e0;case <-c.Done():return 0,c.Err()}}
            <-c.Done();return 0,c.Err()
        })
        result:=pack(ch);result["active"]=atomic.LoadInt32(&active);return result
    }
    if i==10 {
        parent,cancel:=context.WithCancel(context.Background());cancel();var called int32
        ch:=MapOrdered(parent,[]int{1,2},2,func(c context.Context,i,v int)(int,error){atomic.AddInt32(&called,1);return v,nil})
        result:=pack(ch);result["called"]=atomic.LoadInt32(&called);result["unbuffered"]=cap(ch)==0;return result
    }
    if i==11 {
        parent,cancel:=context.WithCancel(context.Background());defer cancel();started:=make(chan int,3);var active int32
        values:=[]int{2,4,8}
        ch:=MapOrdered(parent,values,3,func(c context.Context,i,v int)(int,error){
            atomic.AddInt32(&active,1);defer atomic.AddInt32(&active,-1);started<-i;<-c.Done();return 0,c.Err()
        })
        if !entered(started,3){return map[string]any{"probeTimedOut":true}};cancel()
        result:=pack(ch);result["active"]=atomic.LoadInt32(&active);result["callerValues"]=values;return result
    }
    if i==12 {
        return pack(MapOrdered(context.Background(),[]int{10,20,30,40},1,func(c context.Context,i,v int)(int,error){return 10+i,nil}))
    }
    if i==13 {
        a,cancel:=context.WithCancel(context.Background());defer cancel();startedA:=make(chan int,1);startedB:=make(chan int,1);releaseB:=make(chan struct{})
        ca:=MapOrdered(a,[]int{1},1,func(c context.Context,i,v int)(int,error){startedA<-i;<-c.Done();return 0,c.Err()})
        cb:=MapOrdered(context.Background(),[]int{10,20},1,func(c context.Context,i,v int)(int,error){
            if i==0 {startedB<-i};select {case <-releaseB:return v+i,nil;case <-c.Done():return 0,c.Err()}
        })
        if !entered(startedA,1)||!entered(startedB,1){return map[string]any{"probeTimedOut":true}}
        cancel();ra,ok:=collect(ca);if !ok{return map[string]any{"probeTimedOut":true}};close(releaseB)
        rb,ok:=collect(cb);if !ok{return map[string]any{"probeTimedOut":true}}
        return map[string]any{"a":rows(ra),"b":rows(rb)}
    }
    if i==14 {
        var called int32
        ch:=MapOrdered(context.Background(),nil,4,func(c context.Context,i,v int)(int,error){atomic.AddInt32(&called,1);return v,nil})
        result:=pack(ch);result["called"]=atomic.LoadInt32(&called);result["unbuffered"]=cap(ch)==0;return result
    }
    if i==15 {
        var active,maximum,started int32;gate:=make(chan struct{});values:=make([]int,20)
        ch:=MapOrdered(context.Background(),values,4,func(c context.Context,i,v int)(int,error){
            now:=atomic.AddInt32(&active,1);defer atomic.AddInt32(&active,-1)
            for {old:=atomic.LoadInt32(&maximum);if now<=old||atomic.CompareAndSwapInt32(&maximum,old,now){break}}
            if atomic.AddInt32(&started,1)==4{close(gate)}
            select {case <-gate:return i*i,nil;case <-c.Done():return 0,c.Err()}
        })
        result:=pack(ch);result["maximum"]=atomic.LoadInt32(&maximum);result["active"]=atomic.LoadInt32(&active);return result
    }
    return map[string]any{"invalidProbe":true}
}
func main(){i,_:=strconv.Atoi(os.Args[1]);data,err:=json.Marshal(run(i));if err!=nil{fmt.Println("{\"probeTimedOut\":true}");return};fmt.Println(string(data))}
