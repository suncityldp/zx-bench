import java.lang.reflect.*;
import java.lang.ref.*;
import java.util.*;
import java.util.concurrent.*;

public class CacheProbe {
    static final String cls = "java.util.ArrayList";
    static boolean hit() throws Exception {
        return SchemaCache.load(cls)==ArrayList.class && SchemaCache.load("java.util.HashSet")==HashSet.class
            && SchemaCache.load(cls)==ArrayList.class;
    }

    static boolean weakKeys(Map<?,?> m) throws Exception {
        if (m instanceof WeakHashMap) return true;
        if (m.getClass().getName().startsWith("java.util.Collections$")) {
            for (Field f:m.getClass().getDeclaredFields()) {
                if (Map.class.isAssignableFrom(f.getType())) {
                    f.setAccessible(true);
                    return weakKeys((Map<?,?>)f.get(m));
                }
            }
        }
        return !m.isEmpty() && m.keySet().stream().allMatch(k->k instanceof WeakReference);
    }

    // Inspect the leaf values too when a weak ClassLoader key owns a per-name map.
    static final class Values {
        boolean found, strong, other;
        final List<WeakReference<?>> refs=new ArrayList<>();
        final Set<Object> seen=Collections.newSetFromMap(new IdentityHashMap<>());
        void inspect(Object v) {
            if(v instanceof Class<?>){found=true;strong=true;}
            else if(v instanceof Reference<?> r && r.get() instanceof Class<?>){
                found=true;
                other |= !(r instanceof WeakReference<?>);
                if(r instanceof WeakReference<?> w)refs.add(w);
            } else if(v instanceof Map<?,?> m && seen.add(m)){
                m.values().forEach(this::inspect);
            }
        }
    }

    static boolean reload(Map<Field,Map<?,?>> caches) throws Exception {
        // Clear values deterministically. Keep the original classes live and never force GC.
        Values before=new Values();
        caches.values().forEach(before::inspect);
        if(before.refs.stream().noneMatch(w->w.get()==ArrayList.class))return false;
        before.refs.forEach(Reference::clear);
        try{
            if(SchemaCache.load(cls)!=ArrayList.class)return false;
        }catch(Exception e){return false;}
        Values after=new Values();
        for(Field f:caches.keySet())after.inspect(f.get(null));
        return !after.strong && !after.other && after.refs.stream().anyMatch(w->w.get()==ArrayList.class);
    }
    public static void main(String[] args) throws Exception {
        boolean hit=hit();
        Map<Field,Map<?,?>> caches=new HashMap<>();
        List<ThreadLocal<?>> locals=new ArrayList<>();
        Method present=ThreadLocal.class.getDeclaredMethod("isPresent");
        present.setAccessible(true);
        boolean weak=true, strongValue=false, weakValue=true, removed=true, clear=true;
        for(Field f:SchemaCache.class.getDeclaredFields()){
            if(!Modifier.isStatic(f.getModifiers()))continue;
            f.setAccessible(true);
            Object value=f.get(null);
            if(value instanceof Map<?,?> m){
                Values leaves=new Values();
                leaves.inspect(m);
                if(!leaves.found)continue;
                caches.put(f,m);
                weak &= weakKeys(m);
                strongValue |= leaves.strong;
                weakValue &= !leaves.other && !leaves.strong;
            }
            if(value instanceof ThreadLocal<?> t){
                locals.add(t);
                removed &= (boolean)present.invoke(t) && t.get()!=null;
            }
        }
        Boolean reloaded=caches.isEmpty()||!weakValue?null:reload(caches);
        SchemaCache.unload();
        for(Field f:caches.keySet()){
            Object now=f.get(null);
            clear &= now==null || ((Map<?,?>)now).isEmpty();
        }
        for(ThreadLocal<?> t:locals){
            removed &= !(boolean)present.invoke(t) && t.get()==null;
            t.remove();
        }
        ExecutorService pool=Executors.newFixedThreadPool(32);
        List<Future<Boolean>> tasks=new ArrayList<>();
        for(int n=0;n<32;n++)tasks.add(pool.submit(()->{
            for(int j=0;j<200;j++){
                if(SchemaCache.load(cls)!=ArrayList.class)return false;
                if(j%29==0)SchemaCache.unload();
            }
            return true;
        }));
        pool.shutdown();
        boolean concurrent=true;
        for(Future<Boolean> task:tasks){
            try{ concurrent &= task.get(); }catch(ExecutionException e){ concurrent=false; }
        }
        System.out.printf("{\"hit\":%s,\"weak\":%s,\"weakValue\":%s,\"strongValue\":%s,\"reloaded\":%s,\"clear\":%s,\"removed\":%s,\"concurrent\":%s}%n",
            hit,caches.isEmpty()?null:weak,caches.isEmpty()?null:weakValue,strongValue,reloaded,caches.isEmpty()?null:clear,locals.isEmpty()?null:removed,concurrent);
    }
}
