using System.Reflection.Metadata;
using System.Reflection.Metadata.Ecma335;
using System.Reflection.PortableExecutable;
using System.Text;
using System.Text.RegularExpressions;

namespace ONIStudio;

internal static partial class LocalOniWardrobeMetadata
{
    internal sealed record ItemMeta(string group, int slot, string label);
    internal sealed record OutfitMeta(string id, string group, string label, string[] ids);
    internal sealed record CatalogMetadata(
        Dictionary<string, ItemMeta> items,
        List<OutfitMeta> outfits,
        HashSet<string> knownAnims);

    private sealed record RawItem(string id, int type, string anim, string nameKey);
    private sealed record RawOutfit(int type, string id, string[] itemIds, string nameKey);

    private static readonly string[] PriorityOutfits =
    [
        "StandardYellow", "StandardRed", "StandardGreen", "StandardBlue",
        "permit_standard_bionic_outfit", "permit_standard_regal_neutronium_outfit",
        "permit_minnow_swim_outfit"
    ];

    [GeneratedRegex("<[^>]+>")]
    private static partial Regex RichTagRegex();

    public static CatalogMetadata Load(string gameDirectory, CancellationToken token)
    {
        var items = new Dictionary<string, ItemMeta>(StringComparer.OrdinalIgnoreCase);
        var outfits = new List<OutfitMeta>();
        var knownAnims = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        var dataDir = Path.Combine(gameDirectory, "OxygenNotIncluded_Data");
        var dllPath = Path.Combine(dataDir, "Managed", "Assembly-CSharp.dll");
        if (!File.Exists(dllPath))
            return new(items, outfits, knownAnims);

        try
        {
            var strings = LoadStrings(Path.Combine(dataDir, "StreamingAssets", "strings"), token);
            var (rawItems, rawOutfits) = ParseBlueprints(dllPath, token);

            foreach (var raw in rawItems.Values)
            {
                token.ThrowIfCancellationRequested();
                if (!raw.anim.EndsWith("_kanim", StringComparison.OrdinalIgnoreCase)) continue;
                knownAnims.Add(raw.anim);
                if (!TryMapClothingSlot(raw.type, out var group, out var slot)) continue;
                var stem = raw.anim[..^6];
                var label = ResolveLabel(strings, raw.nameKey);
                var isVisualOnly = raw.id.StartsWith("visonly_", StringComparison.OrdinalIgnoreCase);
                if (!items.TryGetValue(stem, out var existing) ||
                    (!isVisualOnly && !string.IsNullOrEmpty(label) && existing.label == stem))
                {
                    items[stem] = new(group, slot, string.IsNullOrEmpty(label) ? stem : label);
                }
            }

            var seenCombinations = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var raw in rawOutfits)
            {
                token.ThrowIfCancellationRequested();
                if (!TryMapOutfitGroup(raw.type, out var group, out var slotCount)) continue;
                var ids = new string[slotCount];
                Array.Fill(ids, "");
                var hasAny = false;
                foreach (var permitId in raw.itemIds)
                {
                    if (string.IsNullOrEmpty(permitId) || !rawItems.TryGetValue(permitId, out var rawItem)) continue;
                    if (!rawItem.anim.EndsWith("_kanim", StringComparison.OrdinalIgnoreCase)) continue;
                    if (!TryMapClothingSlot(rawItem.type, out var itemGroup, out var slot) || itemGroup != group) continue;
                    ids[slot] = rawItem.anim[..^6];
                    hasAny = true;
                }
                if (!hasAny) continue;
                var signature = group + "|" + string.Join('|', ids);
                if (!seenCombinations.Add(signature)) continue;
                var label = ResolveLabel(strings, raw.nameKey);
                outfits.Add(new(raw.id, group, string.IsNullOrEmpty(label) ? raw.id : label, ids));
            }

            outfits.Sort(CompareOutfits);
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch
        {
            // Keep graceful fallback when game metadata cannot be parsed.
        }

        return new(items, outfits, knownAnims);
    }

    private static int CompareOutfits(OutfitMeta a, OutfitMeta b)
    {
        static int Rank(OutfitMeta o)
        {
            var idx = Array.FindIndex(PriorityOutfits, p => string.Equals(p, o.id, StringComparison.OrdinalIgnoreCase));
            if (idx >= 0) return idx;
            if (o.id.StartsWith("Basic", StringComparison.OrdinalIgnoreCase)) return 100;
            return 200;
        }
        var rank = Rank(a).CompareTo(Rank(b));
        return rank != 0 ? rank : StringComparer.OrdinalIgnoreCase.Compare(a.id, b.id);
    }

    private static bool TryMapClothingSlot(int clothingType, out string group, out int slot)
    {
        switch (clothingType)
        {
            case 1: group = "日常服"; slot = 0; return true; // DupeTops
            case 3: group = "日常服"; slot = 1; return true; // DupeGloves
            case 2: group = "日常服"; slot = 2; return true; // DupeBottoms
            case 4: group = "日常服"; slot = 3; return true; // DupeShoes
            case >= 7 and <= 11: group = "气压服"; slot = clothingType - 7; return true;
            case >= 18 and <= 21: group = "喷气服"; slot = clothingType - 18; return true;
            default: group = ""; slot = -1; return false;
        }
    }

    private static bool TryMapOutfitGroup(int outfitType, out string group, out int slotCount)
    {
        switch (outfitType)
        {
            case 0: group = "日常服"; slotCount = 4; return true;
            case 2: group = "气压服"; slotCount = 5; return true;
            case 3: group = "喷气服"; slotCount = 4; return true;
            default: group = ""; slotCount = 0; return false;
        }
    }

    private static string ResolveLabel(Dictionary<string, string> strings, string key)
    {
        if (string.IsNullOrEmpty(key) || !strings.TryGetValue(key, out var value)) return "";
        return RichTagRegex().Replace(value, "").Trim();
    }

    private static Dictionary<string, string> LoadStrings(string stringsDir, CancellationToken token)
    {
        var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (!Directory.Exists(stringsDir)) return map;

        var poPath = Path.Combine(stringsDir, "strings_preinstalled_zh_klei.po");
        if (!File.Exists(poPath))
            poPath = Directory.EnumerateFiles(stringsDir, "*_zh_*.po").FirstOrDefault()
                  ?? Path.Combine(stringsDir, "strings_template.pot");
        if (!File.Exists(poPath)) return map;

        string? ctx = null;
        var msgid = new StringBuilder();
        var msgstr = new StringBuilder();
        var section = 0; // 1 = msgid, 2 = msgstr

        void Flush()
        {
            if (!string.IsNullOrEmpty(ctx))
            {
                var text = msgstr.Length > 0 ? msgstr.ToString() : msgid.ToString();
                if (!string.IsNullOrEmpty(text)) map[ctx] = text;
            }
            ctx = null;
            msgid.Clear();
            msgstr.Clear();
            section = 0;
        }

        using var stream = new FileStream(poPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        using var reader = new StreamReader(stream, Encoding.UTF8);
        while (reader.ReadLine() is { } line)
        {
            token.ThrowIfCancellationRequested();
            if (line.Length == 0)
            {
                Flush();
                continue;
            }
            if (line.StartsWith("msgctxt \"", StringComparison.Ordinal) && line.EndsWith('"'))
            {
                Flush();
                ctx = UnescapePo(line.AsSpan(9, line.Length - 10));
            }
            else if (line.StartsWith("msgid \"", StringComparison.Ordinal) && line.EndsWith('"'))
            {
                section = 1;
                msgid.Append(UnescapePo(line.AsSpan(7, line.Length - 8)));
            }
            else if (line.StartsWith("msgstr \"", StringComparison.Ordinal) && line.EndsWith('"'))
            {
                section = 2;
                msgstr.Append(UnescapePo(line.AsSpan(8, line.Length - 9)));
            }
            else if (line.StartsWith('"') && line.EndsWith('"') && line.Length >= 2)
            {
                var part = UnescapePo(line.AsSpan(1, line.Length - 2));
                if (section == 1) msgid.Append(part);
                else if (section == 2) msgstr.Append(part);
            }
        }
        Flush();
        return map;
    }

    private static string UnescapePo(ReadOnlySpan<char> raw)
    {
        if (!raw.Contains('\\')) return raw.ToString();
        var sb = new StringBuilder(raw.Length);
        for (var i = 0; i < raw.Length; i++)
        {
            if (raw[i] == '\\' && i + 1 < raw.Length)
            {
                switch (raw[++i])
                {
                    case 'n': sb.Append(' '); break;
                    case 'r': break;
                    case 't': sb.Append(' '); break;
                    case '"': sb.Append('"'); break;
                    case '\\': sb.Append('\\'); break;
                    default: sb.Append(raw[i]); break;
                }
            }
            else
            {
                sb.Append(raw[i]);
            }
        }
        return sb.ToString();
    }

    private static (Dictionary<string, RawItem> items, List<RawOutfit> outfits) ParseBlueprints(string dllPath, CancellationToken token)
    {
        var items = new Dictionary<string, RawItem>(StringComparer.OrdinalIgnoreCase);
        var outfits = new List<RawOutfit>();

        using var stream = new FileStream(dllPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        using var pe = new PEReader(stream);
        var md = pe.GetMetadataReader();

        foreach (var th in md.TypeDefinitions)
        {
            token.ThrowIfCancellationRequested();
            var td = md.GetTypeDefinition(th);
            var typeName = md.GetString(td.Name);
            if (!typeName.StartsWith("Blueprints", StringComparison.Ordinal)) continue;

            foreach (var mh in td.GetMethods())
            {
                var m = md.GetMethodDefinition(mh);
                if (m.RelativeVirtualAddress == 0) continue;
                var il = pe.GetMethodBody(m.RelativeVirtualAddress).GetILBytes();
                if (il == null) continue;
                var strs = new List<string>();
                var ints = new List<int>();
                var fields = new List<string>();
                string[]? curArr = null;

                for (var i = 0; i < il.Length;)
                {
                    var op = il[i++];
                    var sz = 0;
                    if (op == 0xFE)
                    {
                        if (i >= il.Length) break;
                        var op2 = il[i++];
                        sz = op2 switch
                        {
                            0x09 or 0x0A or 0x0B or 0x0C or 0x0D or 0x0E => 2,
                            0x06 or 0x07 or 0x15 or 0x16 => 4,
                            _ => 0
                        };
                    }
                    else if (op == 0x72 && i + 4 <= il.Length)
                    {
                        var s = md.GetUserString(MetadataTokens.UserStringHandle(BitConverter.ToInt32(il, i)));
                        strs.Add(s);
                        if (curArr != null && ints.Count > 0)
                        {
                            var idx = ints[^1];
                            if (idx >= 0 && idx < curArr.Length) curArr[idx] = s;
                        }
                        sz = 4;
                    }
                    else if (op == 0x7E && i + 4 <= il.Length)
                    {
                        var h = MetadataTokens.EntityHandle(BitConverter.ToInt32(il, i));
                        if (h.Kind == HandleKind.FieldDefinition)
                            fields.Add(GetFullFieldPath(md, (FieldDefinitionHandle)h));
                        sz = 4;
                    }
                    else if (op == 0x1F && i + 1 <= il.Length)
                    {
                        ints.Add((sbyte)il[i]);
                        sz = 1;
                    }
                    else if (op == 0x20 && i + 4 <= il.Length)
                    {
                        ints.Add(BitConverter.ToInt32(il, i));
                        sz = 4;
                    }
                    else if (op is >= 0x16 and <= 0x1E)
                    {
                        ints.Add(op - 0x16);
                    }
                    else if (op == 0x8D && i + 4 <= il.Length)
                    {
                        var arrLen = ints.Count > 0 ? ints[^1] : 0;
                        curArr = arrLen is > 0 and <= 64 ? new string[arrLen] : null;
                        sz = 4;
                    }
                    else if (op is 0x28 or 0x6F or 0x73 && i + 4 <= il.Length)
                    {
                        var h = MetadataTokens.EntityHandle(BitConverter.ToInt32(il, i));
                        var (targetType, targetMethod) = ResolveMemberName(md, h);

                        if (targetMethod == "AddClothing" && strs.Count >= 2 && ints.Count >= 2)
                        {
                            var pid = strs[^2];
                            items[pid] = new(pid, ints[0], strs[^1], $"STRINGS.BLUEPRINTS.{pid.ToUpperInvariant()}.NAME");
                            strs.Clear(); ints.Clear(); fields.Clear(); curArr = null;
                        }
                        else if (targetType == "ClothingItemInfo" && targetMethod == ".ctor" && strs.Count >= 2 && ints.Count >= 2)
                        {
                            var pid = strs[0];
                            items[pid] = new(pid, ints[^2], strs[^1], fields.Count > 0 ? fields[0] : "");
                            strs.Clear(); ints.Clear(); fields.Clear(); curArr = null;
                        }
                        else if (targetMethod == "AddOutfit" && strs.Count >= 1 && ints.Count >= 1 && curArr != null)
                        {
                            var oid = strs[0];
                            outfits.Add(new(ints[0], oid, curArr, $"STRINGS.BLUEPRINTS.{oid.ToUpperInvariant()}.NAME"));
                            strs.Clear(); ints.Clear(); fields.Clear(); curArr = null;
                        }
                        else if (targetMethod.StartsWith("<SetupClothingOutfits>g__Add", StringComparison.Ordinal) &&
                                 strs.Count >= 1 && ints.Count >= 1 && curArr != null)
                        {
                            outfits.Add(new(ints[^1], strs[0], curArr, fields.Count > 0 ? fields[0] : ""));
                            strs.Clear(); ints.Clear(); fields.Clear(); curArr = null;
                        }
                        else if (targetMethod is not ("ToString" or "op_Implicit" or "GetDlcId"))
                        {
                            strs.Clear(); ints.Clear(); fields.Clear(); curArr = null;
                        }
                        sz = 4;
                    }
                    else if (op == 0x45 && i + 4 <= il.Length)
                    {
                        sz = 4 + BitConverter.ToInt32(il, i) * 4;
                    }
                    else if (op is 0x0E or 0x0F or 0x10 or 0x11 or 0x12 or 0x13 or (>= 0x2B and <= 0x37) or 0xDE)
                    {
                        sz = 1;
                    }
                    else if (op is 0x22)
                    {
                        sz = 4;
                    }
                    else if (op is 0x21 or 0x23)
                    {
                        sz = 8;
                    }
                    else if (op is 0x27 or 0x29 or (>= 0x38 and <= 0x44) or 0x70 or 0x71 or 0x74 or 0x75
                             or 0x79 or 0x7B or 0x7C or 0x7D or 0x7F or 0x80 or 0x81 or 0x8C or 0x8F or 0xA3 or 0xA4
                             or 0xA5 or 0xC2 or 0xC6 or 0xD0 or 0xDD)
                    {
                        sz = 4;
                    }
                    i += sz;
                }
            }
        }

        return (items, outfits);
    }

    private static (string typeName, string methodName) ResolveMemberName(MetadataReader md, EntityHandle h)
    {
        if (h.Kind == HandleKind.MethodDefinition)
        {
            var mdDef = md.GetMethodDefinition((MethodDefinitionHandle)h);
            var dt = md.GetTypeDefinition(mdDef.GetDeclaringType());
            return (md.GetString(dt.Name), md.GetString(mdDef.Name));
        }
        if (h.Kind == HandleKind.MemberReference)
        {
            var mr = md.GetMemberReference((MemberReferenceHandle)h);
            var typeName = mr.Parent.Kind switch
            {
                HandleKind.TypeReference => md.GetString(md.GetTypeReference((TypeReferenceHandle)mr.Parent).Name),
                HandleKind.TypeDefinition => md.GetString(md.GetTypeDefinition((TypeDefinitionHandle)mr.Parent).Name),
                _ => ""
            };
            return (typeName, md.GetString(mr.Name));
        }
        return ("", "");
    }

    private static string GetFullFieldPath(MetadataReader md, FieldDefinitionHandle fh)
    {
        var f = md.GetFieldDefinition(fh);
        var parts = new List<string> { md.GetString(f.Name) };
        var th = f.GetDeclaringType();
        while (!th.IsNil)
        {
            var td = md.GetTypeDefinition(th);
            parts.Add(md.GetString(td.Name));
            var ns = md.GetString(td.Namespace);
            if (!string.IsNullOrEmpty(ns)) parts.Add(ns);
            th = td.GetDeclaringType();
        }
        parts.Reverse();
        return string.Join(".", parts);
    }
}
