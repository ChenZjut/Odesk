// Bridge from credential verification to an authenticated host offer. No RTC
// connection, camera, clipboard, input or session attempt exists while waking.
const failures = {
  password:"设备 ID 或临时密码不正确",
  badPair:"配对码不正确，请核对后重新输入",
  pairExpired:"配对码已失效或已使用，请向对方申请新码",
  assistExpired:"本次现场协助未开放或已失效，请对方重新开启",
  resumeExpired:"恢复票据已失效，请重新验证身份",
  busy:"对方正在连接中，请稍后再试",
  limit:"尝试次数过多，请稍后重试",
  offline:"电脑离线，请联系机主检查电源和网络",
  wakeExpired:"等待已过期，请重新检查设备状态",
  nodeTimeout:"节点离线，请检查节点供电与网络后重试",
  hostTimeout:"电脑未响应，请先核对电源状态",
  serviceTimeout:"电脑已响应，远控服务未启动，请检查自启设置",
  loginRequired:"请先在远端电脑登录并启动远控服务",
  expired:"唤醒任务已过期，请重新检查设备状态",
  changed:"设备身份已变化，请重新核对设备",
  unbound:"唤醒绑定已撤销，请联系机主",
  unknown:"开机结果未知，已停止自动连接，请先检查电脑状态",
  cancelled:"唤醒任务已取消",
  stopped:"已停止等待，已取得执行权的开机操作可能继续"
};
const hints = {
  waitingNode:"等待家中节点上线", claimed:"节点已领取，等待执行",
  executing:"节点正在处理开机请求", waitingHost:"请求已发送，等待电脑响应",
  waitingService:"电脑已响应，等待远控服务启动"
};
const request = (path,data,options) => fetch("/api/"+path,{method:"POST",
  headers:{"Content-Type":"application/json"},body:JSON.stringify(data),...options});

export async function post(path,data,signal,finish) {
  signal.throwIfAborted();
  const abort = new AbortController();
  const stop = () => abort.abort();
  signal.addEventListener("abort",stop,{once:true});
  const timer = setTimeout(stop,25000);
  try {
    const response = await request(path,data,{signal:abort.signal});
    const result = await response.json();
    if (!response.ok) {
      finish(failures[result.reason] || "无法建立安全连接，请检查设备和网络");
      throw Error("request failed");
    }
    return result;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort",stop);
  }
}

function pause(signal,show) {
  return new Promise((resolve,reject) => {
    function abort() { clearTimeout(timer); reject(signal.reason); }
    function proceed() {
      clearTimeout(timer);
      signal.removeEventListener("abort",abort);
      resolve();
    }
    signal.addEventListener("abort",abort,{once:true});
    const timer = setTimeout(show ? () => {
      signal.removeEventListener("abort",abort);
      reject(Error("intent expired"));
    } : proceed,show ? 60000 : 500);
    if (show) show("电脑已休眠","已绑定模拟节点，本次唤醒仍需机主确认连接",false,{run:proceed});
  });
}

export async function arrive(credentials,client,signal,show,finish,report) {
  const {entry,id,viewOnly} = credentials;
  const visit = entry === "pair" ? 2 : entry === "assist" ? 1 : 4;
  const send = (path,data) => post(path,data,signal,finish);
  const opening = send("offer",{...credentials,client});
  credentials.password = "";
  let result = await opening;
  signal.throwIfAborted();
  if (result.asleep) {
    const token = result.token;
    let started = false;
    const cancel = async () => {
      const waiting = started && signal.reason === "exit";
      const uncertain = "已停止自动连接，尚未确认取消开机";
      if (waiting) queueMicrotask(() => report(uncertain));
      try {
        const reply = await request("cancel",{token},{keepalive:true});
        const {state} = await reply.json();
        if (waiting) report(failures[state] || uncertain);
      } catch { /* local cancellation is final even with no response */ }
    };
    signal.addEventListener("abort",cancel,{once:true});
    try {
      await pause(signal,show);
      started = true;
      show("正在唤醒","正在核对节点");
      let progress = await send("wake",{token});
      const until = performance.now()+180000;
      while (progress.state !== "ready") {
        signal.throwIfAborted();
        const hint = hints[progress.state];
        if (!hint || performance.now() >= until) {
          finish(failures[progress.state] || failures.wakeExpired);
          throw Error("wake ended");
        }
        show("模拟唤醒",hint,false,{stop:progress.granted});
        await pause(signal);
        progress = await send("progress",{token});
      }
      signal.throwIfAborted();
      show("远控服务已上线","正在重新核对设备和权限");
      result = await send("offer",{id,entry,viewOnly,client,wakeToken:token});
    } catch (error) {
      if (!signal.aborted) finish(started ? failures.unknown : failures.wakeExpired);
      throw error;
    } finally { signal.removeEventListener("abort",cancel); }
  }
  signal.throwIfAborted();
  if (!/^\d{9}$/.test(result.id) || (entry !== "pair" && result.id !== id))
    throw Error("unexpected device");
  return {...result,visit};
}
