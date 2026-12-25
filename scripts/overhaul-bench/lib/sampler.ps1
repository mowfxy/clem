# Reads one line at a time from stdin ("<root pid>") and answers with one JSON line: that process and everything it
# started, with cumulative CPU time, CPU cycles, context switches and memory, plus the CPU time of the rest of the PC.
# One NtQuerySystemInformation call covers every process, so sampling costs the measured app nothing and little else.
# Context switches: Windows counts them per thread; a thread's count goes when it ends, so gains are added up here.
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class ClemSampler {
  [DllImport("ntdll.dll")] static extern int NtQuerySystemInformation(int cls, IntPtr buf, int len, out int need);
  class P { public long pid, parent, created, user, kernel, ws, wsPrivate, commit; public ulong cycles; public uint threads, handles; public string name; public long cs; }
  static Dictionary<string, uint> last = new Dictionary<string, uint>();
  static Dictionary<string, long> total = new Dictionary<string, long>();
  static IntPtr buf = IntPtr.Zero; static int size = 1 << 20;
  static List<P> Read() {
    for (;;) {
      if (buf == IntPtr.Zero) buf = Marshal.AllocHGlobal(size);
      int need; int r = NtQuerySystemInformation(5, buf, size, out need);
      if (r == unchecked((int)0xC0000004)) { Marshal.FreeHGlobal(buf); buf = IntPtr.Zero; size = Math.Max(need, size) + (1 << 18); continue; }
      if (r != 0) throw new Exception("NtQuerySystemInformation 0x" + r.ToString("x"));
      break;
    }
    var all = new List<P>(); long at = buf.ToInt64(); var seen = new Dictionary<string, uint>();
    for (;;) {
      IntPtr e = new IntPtr(at); var p = new P();
      uint next = (uint)Marshal.ReadInt32(e, 0); p.threads = (uint)Marshal.ReadInt32(e, 4);
      p.wsPrivate = Marshal.ReadInt64(e, 8); p.cycles = (ulong)Marshal.ReadInt64(e, 24); p.created = Marshal.ReadInt64(e, 32); p.user = Marshal.ReadInt64(e, 40); p.kernel = Marshal.ReadInt64(e, 48);
      int nl = (ushort)Marshal.ReadInt16(e, 56); IntPtr np = Marshal.ReadIntPtr(e, 64); p.name = nl > 0 ? Marshal.PtrToStringUni(np, nl / 2) : "";
      p.pid = Marshal.ReadInt64(e, 80); p.parent = Marshal.ReadInt64(e, 88); p.handles = (uint)Marshal.ReadInt32(e, 96);
      p.ws = Marshal.ReadInt64(e, 144); p.commit = Marshal.ReadInt64(e, 200);
      string pk = p.pid + "/" + p.created; long sum; total.TryGetValue(pk, out sum);
      for (int i = 0; i < p.threads; i++) {
        IntPtr t = new IntPtr(at + 256 + 80L * i); uint c = (uint)Marshal.ReadInt32(t, 64); string k = pk + "/" + Marshal.ReadInt64(t, 48) + "/" + Marshal.ReadInt64(t, 16);
        uint was; last.TryGetValue(k, out was); sum += unchecked(c - was); seen[k] = c;
      }
      total[pk] = sum; p.cs = sum; all.Add(p);
      if (next == 0) break; at += next;
    }
    last = seen; return all;
  }
  public static string Snap(long root) {
    var all = Read(); long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    var ours = new HashSet<long>(); var born = new Dictionary<long, long>();
    foreach (var p in all) if (p.pid == root) { ours.Add(root); born[root] = p.created; }
    // A pid can be reused: a child is ours only if it began after its parent.
    for (bool more = true; more;) { more = false; foreach (var p in all) if (!ours.Contains(p.pid) && ours.Contains(p.parent) && p.created >= born[p.parent]) { ours.Add(p.pid); born[p.pid] = p.created; more = true; } }
    long other = 0; var b = new StringBuilder(); b.Append("{\"t\":").Append(now).Append(",\"p\":["); bool first = true;
    foreach (var p in all) {
      if (!ours.Contains(p.pid)) { if (p.pid != 0) other += p.user + p.kernel; continue; }
      if (!first) b.Append(','); first = false;
      b.Append("{\"pid\":").Append(p.pid).Append(",\"parent\":").Append(p.parent).Append(",\"name\":\"").Append(p.name.Replace("\\", "").Replace("\"", "")).Append("\",\"cpuMs\":").Append((p.user + p.kernel) / 10000)
       .Append(",\"cycles\":").Append(p.cycles).Append(",\"cs\":").Append(p.cs).Append(",\"ws\":").Append(p.ws).Append(",\"wsPrivate\":").Append(p.wsPrivate).Append(",\"commit\":").Append(p.commit)
       .Append(",\"threads\":").Append(p.threads).Append(",\"handles\":").Append(p.handles).Append('}');
    }
    return b.Append("],\"otherCpuMs\":").Append(other / 10000).Append('}').ToString();
  }
  public static void Run() {
    var o = Console.Out; o.WriteLine("ready"); o.Flush(); string line;
    while ((line = Console.In.ReadLine()) != null) { line = line.Trim(); if (line == "") continue; try { o.WriteLine(Snap(long.Parse(line))); } catch (Exception e) { o.WriteLine("{\"error\":\"" + e.Message.Replace("\"", "") + "\"}"); } o.Flush(); }
  }
}
'@
[ClemSampler]::Run()
