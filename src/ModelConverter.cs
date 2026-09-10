using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;

namespace JavaToBedrock
{
    public class ModelCube
    {
        public string Name { get; set; }
        public float[] Origin { get; set; }
        public float[] Size { get; set; }
        public float[] UV { get; set; }
        public float Inflate { get; set; }
        public bool Mirror { get; set; }
        public float[] Pivot { get; set; }
        public float[] Rotation { get; set; }

        public ModelCube()
        {
            Origin = new float[3];
            Size = new float[3];
            UV = new float[2];
            Inflate = 0f;
            Mirror = false;
            Pivot = null;
            Rotation = null;
        }
    }

    public class ModelBone
    {
        public string Name { get; set; }
        public string Parent { get; set; }
        public float[] Pivot { get; set; }
        public float[] Rotation { get; set; }
        public bool Mirror { get; set; }
        public List<ModelCube> Cubes { get; set; }

        public ModelBone()
        {
            Pivot = new float[3];
            Rotation = new float[3];
            Mirror = false;
            Cubes = new List<ModelCube>();
        }
    }

    public class ModelGeometry
    {
        public string Identifier { get; set; }
        public int TextureWidth { get; set; }
        public int TextureHeight { get; set; }
        public float VisibleBoundsWidth { get; set; }
        public float VisibleBoundsHeight { get; set; }
        public float[] VisibleBoundsOffset { get; set; }
        public List<ModelBone> Bones { get; set; }

        public ModelGeometry()
        {
            Identifier = "geometry.model";
            TextureWidth = 64;
            TextureHeight = 64;
            VisibleBoundsWidth = 2f;
            VisibleBoundsHeight = 2f;
            VisibleBoundsOffset = new float[] { 0, 1f, 0 };
            Bones = new List<ModelBone>();
        }

        public void CalculateVisibleBounds()
        {
            float minX = float.MaxValue, maxX = float.MinValue;
            float minY = float.MaxValue, maxY = float.MinValue;
            float minZ = float.MaxValue, maxZ = float.MinValue;
            bool hasCubes = false;

            foreach (var bone in Bones)
            {
                foreach (var cube in bone.Cubes)
                {
                    hasCubes = true;
                    minX = Math.Min(minX, cube.Origin[0]);
                    maxX = Math.Max(maxX, cube.Origin[0] + cube.Size[0]);
                    minY = Math.Min(minY, cube.Origin[1]);
                    maxY = Math.Max(maxY, cube.Origin[1] + cube.Size[1]);
                    minZ = Math.Min(minZ, cube.Origin[2]);
                    maxZ = Math.Max(maxZ, cube.Origin[2] + cube.Size[2]);
                }
            }

            if (!hasCubes) return;

            float radius = Math.Max(Math.Abs(minX), Math.Max(Math.Abs(maxX), Math.Max(Math.Abs(minZ), Math.Abs(maxZ))));
            VisibleBoundsWidth = (float)Math.Ceiling((radius * 2f) / 16f);
            if (VisibleBoundsWidth < 1f) VisibleBoundsWidth = 1f;

            float yMin = (float)Math.Floor(minY / 16f);
            float yMax = (float)Math.Ceiling(maxY / 16f);
            VisibleBoundsHeight = Math.Max(1f, yMax - yMin);
            VisibleBoundsOffset = new float[] { 0, (yMax + yMin) / 2f, 0 };
        }
    }

    public static class ModelParser
    {
        private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;

        public static ModelGeometry ParseJavaEntity(string javaCode)
        {
            var geo = new ModelGeometry();
            
            var classMatch = Regex.Match(javaCode, @"public\s+class\s+([A-Za-z0-9_]+)");
            if (classMatch.Success)
            {
                geo.Identifier = "geometry." + classMatch.Groups[1].Value;
            }

            var texLayerMatch = Regex.Match(javaCode, @"LayerDefinition\.create\s*\(\s*[A-Za-z0-9_]+\s*,\s*(\d+)\s*,\s*(\d+)\s*\)");
            if (texLayerMatch.Success)
            {
                geo.TextureWidth = int.Parse(texLayerMatch.Groups[1].Value);
                geo.TextureHeight = int.Parse(texLayerMatch.Groups[2].Value);
            }
            else
            {
                var yarnTexMatch = Regex.Match(javaCode, @"TexturedModelData\.of\s*\(\s*[A-Za-z0-9_]+\s*,\s*(\d+)\s*,\s*(\d+)\s*\)");
                if (yarnTexMatch.Success)
                {
                    geo.TextureWidth = int.Parse(yarnTexMatch.Groups[1].Value);
                    geo.TextureHeight = int.Parse(yarnTexMatch.Groups[2].Value);
                }
                else
                {
                    var wMatch = Regex.Match(javaCode, @"(?:textureWidth|texWidth)\s*=\s*(\d+)");
                    var hMatch = Regex.Match(javaCode, @"(?:textureHeight|texHeight)\s*=\s*(\d+)");
                    if (wMatch.Success) geo.TextureWidth = int.Parse(wMatch.Groups[1].Value);
                    if (hMatch.Success) geo.TextureHeight = int.Parse(hMatch.Groups[1].Value);
                }
            }

            var bonesDict = new Dictionary<string, ModelBone>(StringComparer.OrdinalIgnoreCase);

            // Matches both with variable assignment: PartDefinition head = root.addOrReplaceChild(...)
            // and without variable assignment: root.addOrReplaceChild(...)
            var partDefRegex = new Regex(@"(?:(?:PartDefinition|ModelPartData)\s+([A-Za-z0-9_]+)\s*=\s*)?([A-Za-z0-9_]+)\.(?:addOrReplaceChild|addChild)\s*\(\s*""([^""]+)""\s*,\s*([\s\S]*?),\s*(PartPose|ModelTransform)\.([A-Za-z0-9_]+)\s*\((.*?)\)\s*\);", RegexOptions.Multiline);
            var partMatches = partDefRegex.Matches(javaCode);

            if (partMatches.Count > 0)
            {
                foreach (Match m in partMatches)
                {
                    string varName = m.Groups[1].Success && !string.IsNullOrEmpty(m.Groups[1].Value) ? m.Groups[1].Value : m.Groups[3].Value;
                    string parentVar = m.Groups[2].Value;
                    string boneName = m.Groups[3].Value;
                    string cubesBlock = m.Groups[4].Value;
                    string poseParams = m.Groups[7].Value;

                    var bone = new ModelBone { Name = boneName };

                    if (bonesDict.ContainsKey(parentVar))
                    {
                        bone.Parent = bonesDict[parentVar].Name;
                    }

                    var nums = ParseFloats(poseParams);
                    float jx = nums.Length > 0 ? nums[0] : 0f;
                    float jy = nums.Length > 1 ? nums[1] : 0f;
                    float jz = nums.Length > 2 ? nums[2] : 0f;

                    if (string.IsNullOrEmpty(bone.Parent))
                    {
                        bone.Pivot[0] = jx;
                        bone.Pivot[1] = 24f - jy;
                        bone.Pivot[2] = jz;
                    }
                    else
                    {
                        var parentBone = bonesDict[parentVar];
                        bone.Pivot[0] = parentBone.Pivot[0] + jx;
                        bone.Pivot[1] = parentBone.Pivot[1] - jy;
                        bone.Pivot[2] = parentBone.Pivot[2] + jz;
                    }

                    if (nums.Length >= 6)
                    {
                        bone.Rotation[0] = RadToDeg(nums[3]);
                        bone.Rotation[1] = RadToDeg(nums[4]);
                        bone.Rotation[2] = RadToDeg(nums[5]);
                    }

                    ParseCubesMojang117(cubesBlock, bone);

                    bonesDict[varName] = bone;
                    bonesDict[boneName] = bone;
                    geo.Bones.Add(bone);
                }
            }
            else
            {
                ParseLegacyJavaEntity(javaCode, geo);
            }

            geo.CalculateVisibleBounds();
            return geo;
        }

        private static void ParseCubesMojang117(string cubesBlock, ModelBone bone)
        {
            var cubeCallRegex = new Regex(@"(?:\.texOffs|\.uv)\s*\(\s*(-?\d+)\s*,\s*(-?\d+)\s*\)(?:\s*\.mirror\s*\(\s*(true|false)?\s*\))?\s*\.(?:addBox|cuboid)\s*\((.*?)\)", RegexOptions.Singleline);
            var matches = cubeCallRegex.Matches(cubesBlock);

            foreach (Match m in matches)
            {
                float u = float.Parse(m.Groups[1].Value, Inv);
                float v = float.Parse(m.Groups[2].Value, Inv);
                bool mirror = m.Groups[3].Success && (m.Groups[3].Value == "" || m.Groups[3].Value == "true");

                var args = ParseFloats(m.Groups[4].Value);
                if (args.Length >= 6)
                {
                    float jx = args[0];
                    float jy = args[1];
                    float jz = args[2];
                    float dx = args[3];
                    float dy = args[4];
                    float dz = args[5];
                    float inflate = args.Length > 6 ? args[6] : 0f;

                    var cube = new ModelCube
                    {
                        Origin = new float[] {
                            bone.Pivot[0] + jx,
                            bone.Pivot[1] - jy - dy,
                            bone.Pivot[2] + jz
                        },
                        Size = new float[] { dx, dy, dz },
                        UV = new float[] { u, v },
                        Inflate = inflate,
                        Mirror = mirror
                    };

                    bone.Cubes.Add(cube);
                }
            }
        }

        private static void ParseLegacyJavaEntity(string javaCode, ModelGeometry geo)
        {
            var bones = new Dictionary<string, ModelBone>(StringComparer.OrdinalIgnoreCase);

            var lines = javaCode.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
            foreach (var rawLine in lines)
            {
                string line = rawLine.Trim();
                if (line.StartsWith("//") || line.StartsWith("/*")) continue;

                var initMatch = Regex.Match(line, @"(?:ModelRenderer|RendererModel)\s+([A-Za-z0-9_]+)\s*=\s*new\s+(?:ModelRenderer|RendererModel)");
                if (!initMatch.Success)
                {
                    initMatch = Regex.Match(line, @"([A-Za-z0-9_]+)\s*=\s*new\s+(?:ModelRenderer|RendererModel)");
                }
                if (initMatch.Success)
                {
                    string bname = initMatch.Groups[1].Value;
                    if (!bones.ContainsKey(bname))
                    {
                        var b = new ModelBone { Name = bname };
                        bones[bname] = b;
                        geo.Bones.Add(b);
                    }
                }

                var posMatch = Regex.Match(line, @"([A-Za-z0-9_]+)\.(?:setRotationPoint|setPos)\s*\((.*?)\)");
                if (posMatch.Success && bones.ContainsKey(posMatch.Groups[1].Value))
                {
                    var b = bones[posMatch.Groups[1].Value];
                    var nums = ParseFloats(posMatch.Groups[2].Value);
                    if (nums.Length >= 3)
                    {
                        b.Pivot[0] = nums[0];
                        b.Pivot[1] = 24f - nums[1];
                        b.Pivot[2] = nums[2];
                    }
                }

                var parentMatch = Regex.Match(line, @"([A-Za-z0-9_]+)\.addChild\s*\(\s*([A-Za-z0-9_]+)\s*\)");
                if (parentMatch.Success)
                {
                    string p = parentMatch.Groups[1].Value;
                    string c = parentMatch.Groups[2].Value;
                    if (bones.ContainsKey(c))
                    {
                        bones[c].Parent = p;
                    }
                }

                var rotMatch = Regex.Match(line, @"(?:setRotationAngle|setRotation|setRotateAngle)\s*\(\s*([A-Za-z0-9_]+)\s*,\s*(.*?)\)");
                if (rotMatch.Success && bones.ContainsKey(rotMatch.Groups[1].Value))
                {
                    var b = bones[rotMatch.Groups[1].Value];
                    var nums = ParseFloats(rotMatch.Groups[2].Value);
                    if (nums.Length >= 3)
                    {
                        b.Rotation[0] = RadToDeg(nums[0]);
                        b.Rotation[1] = RadToDeg(nums[1]);
                        b.Rotation[2] = RadToDeg(nums[2]);
                    }
                }

                var cubeAddMatch = Regex.Match(line, @"([A-Za-z0-9_]+)(?:\.(?:texOffs|setTextureOffset)\s*\(\s*(-?\d+)\s*,\s*(-?\d+)\s*\))?\.addBox\s*\((.*?)\)");
                if (cubeAddMatch.Success && bones.ContainsKey(cubeAddMatch.Groups[1].Value))
                {
                    var b = bones[cubeAddMatch.Groups[1].Value];
                    float u = cubeAddMatch.Groups[2].Success ? float.Parse(cubeAddMatch.Groups[2].Value, Inv) : 0f;
                    float v = cubeAddMatch.Groups[3].Success ? float.Parse(cubeAddMatch.Groups[3].Value, Inv) : 0f;
                    var nums = ParseFloats(cubeAddMatch.Groups[4].Value);
                    if (nums.Length >= 6)
                    {
                        b.Cubes.Add(new ModelCube
                        {
                            Origin = new float[] { b.Pivot[0] + nums[0], b.Pivot[1] - nums[1] - nums[4], b.Pivot[2] + nums[2] },
                            Size = new float[] { nums[3], nums[4], nums[5] },
                            UV = new float[] { u, v },
                            Inflate = nums.Length > 6 ? nums[6] : 0f
                        });
                    }
                }
            }
        }

        public static ModelGeometry ParseOptiFineJem(string json)
        {
            var geo = new ModelGeometry { Identifier = "geometry.optifine_model" };
            var root = SimpleJson.Parse(json) as JsonObject;
            if (root == null) return geo;

            if (root.ContainsKey("textureSize"))
            {
                var texArr = root["textureSize"] as JsonArray;
                if (texArr != null && texArr.Count >= 2)
                {
                    geo.TextureWidth = Convert.ToInt32(texArr[0]);
                    geo.TextureHeight = Convert.ToInt32(texArr[1]);
                }
            }

            if (root.ContainsKey("models"))
            {
                var models = root["models"] as JsonArray;
                if (models != null)
                {
                    foreach (var mObj in models)
                    {
                        var b = mObj as JsonObject;
                        if (b != null)
                        {
                            ParseOptiFinePart(b, null, geo);
                        }
                    }
                }
            }

            geo.CalculateVisibleBounds();
            return geo;
        }

        private static void ParseOptiFinePart(JsonObject b, string parentName, ModelGeometry geo)
        {
            string partName = b.GetString("part") ?? b.GetString("id") ?? ("part_" + geo.Bones.Count);
            var bone = new ModelBone
            {
                Name = partName,
                Parent = parentName
            };

            if (b.ContainsKey("translate"))
            {
                var tr = b["translate"] as JsonArray;
                if (tr != null && tr.Count >= 3)
                {
                    float tx = Convert.ToSingle(tr[0], Inv);
                    float ty = Convert.ToSingle(tr[1], Inv);
                    float tz = Convert.ToSingle(tr[2], Inv);
                    bone.Pivot[0] = -tx;
                    bone.Pivot[1] = -ty;
                    bone.Pivot[2] = tz;
                }
            }

            if (b.ContainsKey("rotate"))
            {
                var rot = b["rotate"] as JsonArray;
                if (rot != null && rot.Count >= 3)
                {
                    bone.Rotation[0] = Convert.ToSingle(rot[0], Inv);
                    bone.Rotation[1] = Convert.ToSingle(rot[1], Inv);
                    bone.Rotation[2] = Convert.ToSingle(rot[2], Inv);
                }
            }

            if (b.ContainsKey("boxes"))
            {
                var boxes = b["boxes"] as JsonArray;
                if (boxes != null)
                {
                    foreach (var boxObj in boxes)
                    {
                        var box = boxObj as JsonObject;
                        if (box != null)
                        {
                            var coords = box.GetArray("coordinates");
                            if (coords != null && coords.Count >= 6)
                            {
                                float x = Convert.ToSingle(coords[0], Inv);
                                float y = Convert.ToSingle(coords[1], Inv);
                                float z = Convert.ToSingle(coords[2], Inv);
                                float dx = Convert.ToSingle(coords[3], Inv);
                                float dy = Convert.ToSingle(coords[4], Inv);
                                float dz = Convert.ToSingle(coords[5], Inv);

                                var cube = new ModelCube
                                {
                                    Origin = new float[] { x, y, z },
                                    Size = new float[] { dx, dy, dz },
                                    Inflate = box.GetFloat("sizeAdd", 0f)
                                };

                                var uv = box.GetArray("textureOffset");
                                if (uv != null && uv.Count >= 2)
                                {
                                    cube.UV = new float[] { Convert.ToSingle(uv[0], Inv), Convert.ToSingle(uv[1], Inv) };
                                }

                                bone.Cubes.Add(cube);
                            }
                        }
                    }
                }
            }

            geo.Bones.Add(bone);

            if (b.ContainsKey("submodels"))
            {
                var submodels = b["submodels"] as JsonArray;
                if (submodels != null)
                {
                    foreach (var sub in submodels)
                    {
                        var subObj = sub as JsonObject;
                        if (subObj != null)
                        {
                            ParseOptiFinePart(subObj, bone.Name, geo);
                        }
                    }
                }
            }
        }

        public static ModelGeometry ParseJavaBlockJson(string json)
        {
            var geo = new ModelGeometry { Identifier = "geometry.block" };
            var root = SimpleJson.Parse(json) as JsonObject;
            if (root == null) return geo;

            var mainBone = new ModelBone { Name = "bb_main" };
            geo.Bones.Add(mainBone);

            if (root.ContainsKey("elements"))
            {
                var elements = root["elements"] as JsonArray;
                if (elements != null)
                {
                    foreach (var elemObj in elements)
                    {
                        var elem = elemObj as JsonObject;
                        if (elem != null)
                        {
                            var from = elem.GetArray("from");
                            var to = elem.GetArray("to");
                            if (from != null && to != null && from.Count >= 3 && to.Count >= 3)
                            {
                                float fx = Convert.ToSingle(from[0], Inv);
                                float fy = Convert.ToSingle(from[1], Inv);
                                float fz = Convert.ToSingle(from[2], Inv);
                                float tx = Convert.ToSingle(to[0], Inv);
                                float ty = Convert.ToSingle(to[1], Inv);
                                float tz = Convert.ToSingle(to[2], Inv);

                                float dx = tx - fx;
                                float dy = ty - fy;
                                float dz = tz - fz;
                                float ox = fx - 8f;
                                float oy = fy;
                                float oz = fz - 8f;

                                var cube = new ModelCube
                                {
                                    Origin = new float[] { ox, oy, oz },
                                    Size = new float[] { dx, dy, dz },
                                    UV = new float[] { 0, 0 }
                                };

                                if (elem.ContainsKey("rotation"))
                                {
                                    var rot = elem["rotation"] as JsonObject;
                                    if (rot != null)
                                    {
                                        float angle = rot.GetFloat("angle", 0f);
                                        string axis = rot.GetString("axis") ?? "y";
                                        var originArr = rot.GetArray("origin");
                                        if (originArr != null && originArr.Count >= 3)
                                        {
                                            cube.Pivot = new float[] {
                                                Convert.ToSingle(originArr[0], Inv) - 8f,
                                                Convert.ToSingle(originArr[1], Inv),
                                                Convert.ToSingle(originArr[2], Inv) - 8f
                                            };
                                        }
                                        cube.Rotation = new float[] {
                                            axis == "x" ? angle : 0f,
                                            axis == "y" ? angle : 0f,
                                            axis == "z" ? angle : 0f
                                        };
                                    }
                                }

                                mainBone.Cubes.Add(cube);
                            }
                        }
                    }
                }
            }

            geo.CalculateVisibleBounds();
            return geo;
        }

        public static ModelGeometry ParseBedrockGeoJson(string json)
        {
            var geo = new ModelGeometry();
            var root = SimpleJson.Parse(json) as JsonObject;
            if (root == null) return geo;

            var geos = root.GetArray("minecraft:geometry");
            if (geos == null || geos.Count == 0) return geo;

            var g = geos[0] as JsonObject;
            if (g == null) return geo;

            var desc = g.GetObject("description");
            if (desc != null)
            {
                geo.Identifier = desc.GetString("identifier") ?? "geometry.model";
                geo.TextureWidth = desc.GetInt("texture_width", 64);
                geo.TextureHeight = desc.GetInt("texture_height", 64);
                geo.VisibleBoundsWidth = desc.GetFloat("visible_bounds_width", 2f);
                geo.VisibleBoundsHeight = desc.GetFloat("visible_bounds_height", 2f);
                var vbo = desc.GetArray("visible_bounds_offset");
                if (vbo != null && vbo.Count >= 3)
                {
                    geo.VisibleBoundsOffset = new float[] {
                        Convert.ToSingle(vbo[0], Inv),
                        Convert.ToSingle(vbo[1], Inv),
                        Convert.ToSingle(vbo[2], Inv)
                    };
                }
            }

            var bones = g.GetArray("bones");
            if (bones != null)
            {
                foreach (var bObj in bones)
                {
                    var b = bObj as JsonObject;
                    if (b != null)
                    {
                        var bone = new ModelBone
                        {
                            Name = b.GetString("name") ?? "bone",
                            Parent = b.GetString("parent")
                        };

                        var pivot = b.GetArray("pivot");
                        if (pivot != null && pivot.Count >= 3)
                        {
                            bone.Pivot = new float[] {
                                Convert.ToSingle(pivot[0], Inv),
                                Convert.ToSingle(pivot[1], Inv),
                                Convert.ToSingle(pivot[2], Inv)
                            };
                        }

                        var rot = b.GetArray("rotation");
                        if (rot != null && rot.Count >= 3)
                        {
                            bone.Rotation = new float[] {
                                Convert.ToSingle(rot[0], Inv),
                                Convert.ToSingle(rot[1], Inv),
                                Convert.ToSingle(rot[2], Inv)
                            };
                        }

                        var cubes = b.GetArray("cubes");
                        if (cubes != null)
                        {
                            foreach (var cObj in cubes)
                            {
                                var c = cObj as JsonObject;
                                if (c != null)
                                {
                                    var cube = new ModelCube();
                                    var origin = c.GetArray("origin");
                                    if (origin != null && origin.Count >= 3)
                                    {
                                        cube.Origin = new float[] {
                                            Convert.ToSingle(origin[0], Inv),
                                            Convert.ToSingle(origin[1], Inv),
                                            Convert.ToSingle(origin[2], Inv)
                                        };
                                    }

                                    var size = c.GetArray("size");
                                    if (size != null && size.Count >= 3)
                                    {
                                        cube.Size = new float[] {
                                            Convert.ToSingle(size[0], Inv),
                                            Convert.ToSingle(size[1], Inv),
                                            Convert.ToSingle(size[2], Inv)
                                        };
                                    }

                                    var uv = c.GetArray("uv");
                                    if (uv != null && uv.Count >= 2)
                                    {
                                        cube.UV = new float[] {
                                            Convert.ToSingle(uv[0], Inv),
                                            Convert.ToSingle(uv[1], Inv)
                                        };
                                    }

                                    cube.Inflate = c.GetFloat("inflate", 0f);
                                    cube.Mirror = c.GetBool("mirror", false);

                                    bone.Cubes.Add(cube);
                                }
                            }
                        }

                        geo.Bones.Add(bone);
                    }
                }
            }

            return geo;
        }

        private static float[] ParseFloats(string text)
        {
            var clean = Regex.Replace(text, @"new\s+CubeDeformation\s*\((.*?)\)", "$1");
            clean = Regex.Replace(clean, @"new\s+Dilation\s*\((.*?)\)", "$1");
            var matches = Regex.Matches(clean, @"-?\d+\.?\d*");
            var result = new List<float>();
            foreach (Match m in matches)
            {
                float val;
                if (float.TryParse(m.Value, NumberStyles.Float, Inv, out val))
                {
                    result.Add(val);
                }
            }
            return result.ToArray();
        }

        private static float RadToDeg(float rad)
        {
            return (float)(rad * (180.0 / Math.PI));
        }
    }

    public static class ModelExporter
    {
        private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;

        public static string ExportBedrockGeoJson(ModelGeometry geo, bool pretty = true)
        {
            var sb = new StringBuilder();
            sb.AppendLine("{");
            sb.AppendLine("\t\"format_version\": \"1.12.0\",");
            sb.AppendLine("\t\"minecraft:geometry\": [");
            sb.AppendLine("\t\t{");
            sb.AppendLine("\t\t\t\"description\": {");
            sb.AppendLine(string.Format(Inv, "\t\t\t\t\"identifier\": \"{0}\",", geo.Identifier));
            sb.AppendLine(string.Format(Inv, "\t\t\t\t\"texture_width\": {0},", geo.TextureWidth));
            sb.AppendLine(string.Format(Inv, "\t\t\t\t\"texture_height\": {0},", geo.TextureHeight));
            sb.AppendLine(string.Format(Inv, "\t\t\t\t\"visible_bounds_width\": {0},", FormatFloat(geo.VisibleBoundsWidth)));
            sb.AppendLine(string.Format(Inv, "\t\t\t\t\"visible_bounds_height\": {0},", FormatFloat(geo.VisibleBoundsHeight)));
            sb.AppendLine(string.Format(Inv, "\t\t\t\t\"visible_bounds_offset\": [{0}, {1}, {2}]",
                FormatFloat(geo.VisibleBoundsOffset[0]),
                FormatFloat(geo.VisibleBoundsOffset[1]),
                FormatFloat(geo.VisibleBoundsOffset[2])));
            sb.AppendLine("\t\t\t},");

            sb.AppendLine("\t\t\t\"bones\": [");
            for (int b = 0; b < geo.Bones.Count; b++)
            {
                var bone = geo.Bones[b];
                sb.AppendLine("\t\t\t\t{");
                sb.AppendLine(string.Format(Inv, "\t\t\t\t\t\"name\": \"{0}\",", bone.Name));
                if (!string.IsNullOrEmpty(bone.Parent))
                {
                    sb.AppendLine(string.Format(Inv, "\t\t\t\t\t\"parent\": \"{0}\",", bone.Parent));
                }
                sb.AppendLine(string.Format(Inv, "\t\t\t\t\t\"pivot\": [{0}, {1}, {2}],",
                    FormatFloat(bone.Pivot[0]), FormatFloat(bone.Pivot[1]), FormatFloat(bone.Pivot[2])));

                if (bone.Rotation[0] != 0 || bone.Rotation[1] != 0 || bone.Rotation[2] != 0)
                {
                    sb.AppendLine(string.Format(Inv, "\t\t\t\t\t\"rotation\": [{0}, {1}, {2}],",
                        FormatFloat(bone.Rotation[0]), FormatFloat(bone.Rotation[1]), FormatFloat(bone.Rotation[2])));
                }

                if (bone.Cubes.Count > 0)
                {
                    sb.AppendLine("\t\t\t\t\t\"cubes\": [");
                    for (int c = 0; c < bone.Cubes.Count; c++)
                    {
                        var cube = bone.Cubes[c];
                        var cubeStr = string.Format(Inv, "{{\"origin\": [{0}, {1}, {2}], \"size\": [{3}, {4}, {5}], \"uv\": [{6}, {7}]",
                            FormatFloat(cube.Origin[0]), FormatFloat(cube.Origin[1]), FormatFloat(cube.Origin[2]),
                            FormatFloat(cube.Size[0]), FormatFloat(cube.Size[1]), FormatFloat(cube.Size[2]),
                            FormatFloat(cube.UV[0]), FormatFloat(cube.UV[1]));

                        if (cube.Inflate != 0)
                        {
                            cubeStr += string.Format(Inv, ", \"inflate\": {0}", FormatFloat(cube.Inflate));
                        }
                        if (cube.Mirror)
                        {
                            cubeStr += ", \"mirror\": true";
                        }
                        cubeStr += "}";

                        if (c < bone.Cubes.Count - 1) cubeStr += ",";
                        sb.AppendLine("\t\t\t\t\t\t" + cubeStr);
                    }
                    sb.AppendLine("\t\t\t\t\t]");
                }

                sb.Append("\t\t\t\t}");
                if (b < geo.Bones.Count - 1) sb.Append(",");
                sb.AppendLine();
            }
            sb.AppendLine("\t\t\t]");
            sb.AppendLine("\t\t}");
            sb.AppendLine("\t]");
            sb.AppendLine("}");

            return sb.ToString();
        }

        public static string ExportJava117Entity(ModelGeometry geo)
        {
            string className = geo.Identifier.Replace("geometry.", "");
            if (string.IsNullOrEmpty(className)) className = "CustomModel";

            var sb = new StringBuilder();
            sb.AppendLine("// Made with Blockbench Java-to-Bedrock Model Converter");
            sb.AppendLine("// Exported for Minecraft version 1.17 or later with Mojang mappings");
            sb.AppendLine("// Paste this class into your mod and generate all required imports");
            sb.AppendLine();
            sb.AppendLine(string.Format("public class {0}<T extends Entity> extends EntityModel<T> {{", className));
            sb.AppendLine(string.Format("\tpublic static final ModelLayerLocation LAYER_LOCATION = new ModelLayerLocation(new ResourceLocation(\"modid\", \"{0}\"), \"main\");", className.ToLowerInvariant()));

            foreach (var bone in geo.Bones)
            {
                sb.AppendLine(string.Format("\tprivate final ModelPart {0};", bone.Name));
            }
            sb.AppendLine();

            sb.AppendLine(string.Format("\tpublic {0}(ModelPart root) {{", className));
            foreach (var bone in geo.Bones)
            {
                if (string.IsNullOrEmpty(bone.Parent))
                {
                    sb.AppendLine(string.Format("\t\tthis.{0} = root.getChild(\"{0}\");", bone.Name));
                }
                else
                {
                    sb.AppendLine(string.Format("\t\tthis.{0} = this.{1}.getChild(\"{0}\");", bone.Name, bone.Parent));
                }
            }
            sb.AppendLine("\t}");
            sb.AppendLine();

            sb.AppendLine("\tpublic static LayerDefinition createBodyLayer() {");
            sb.AppendLine("\t\tMeshDefinition meshdefinition = new MeshDefinition();");
            sb.AppendLine("\t\tPartDefinition partdefinition = meshdefinition.getRoot();");
            sb.AppendLine();

            var boneDict = new Dictionary<string, ModelBone>(StringComparer.OrdinalIgnoreCase);
            foreach (var b in geo.Bones) boneDict[b.Name] = b;

            foreach (var bone in geo.Bones)
            {
                string parentVar = string.IsNullOrEmpty(bone.Parent) ? "partdefinition" : bone.Parent;

                float jx, jy, jz;
                if (string.IsNullOrEmpty(bone.Parent))
                {
                    jx = bone.Pivot[0];
                    jy = 24f - bone.Pivot[1];
                    jz = bone.Pivot[2];
                }
                else
                {
                    var parentBone = boneDict[bone.Parent];
                    jx = bone.Pivot[0] - parentBone.Pivot[0];
                    jy = -(bone.Pivot[1] - parentBone.Pivot[1]);
                    jz = bone.Pivot[2] - parentBone.Pivot[2];
                }

                sb.Append(string.Format("\t\tPartDefinition {0} = {1}.addOrReplaceChild(\"{0}\", CubeListBuilder.create()", bone.Name, parentVar));

                foreach (var cube in bone.Cubes)
                {
                    float cx = cube.Origin[0] - bone.Pivot[0];
                    float cy = bone.Pivot[1] - cube.Origin[1] - cube.Size[1];
                    float cz = cube.Origin[2] - bone.Pivot[2];

                    sb.AppendLine();
                    sb.Append(string.Format(Inv, "\t\t\t.texOffs({0}, {1})", (int)cube.UV[0], (int)cube.UV[1]));
                    if (cube.Mirror) sb.Append(".mirror()");
                    sb.Append(string.Format(Inv, ".addBox({0}F, {1}F, {2}F, {3}F, {4}F, {5}F, new CubeDeformation({6}F))",
                        FormatFloat(cx), FormatFloat(cy), FormatFloat(cz),
                        FormatFloat(cube.Size[0]), FormatFloat(cube.Size[1]), FormatFloat(cube.Size[2]),
                        FormatFloat(cube.Inflate)));
                    if (cube.Mirror) sb.Append(".mirror(false)");
                }

                bool hasRot = bone.Rotation[0] != 0 || bone.Rotation[1] != 0 || bone.Rotation[2] != 0;
                if (hasRot)
                {
                    float rx = (float)(bone.Rotation[0] * (Math.PI / 180.0));
                    float ry = (float)(bone.Rotation[1] * (Math.PI / 180.0));
                    float rz = (float)(bone.Rotation[2] * (Math.PI / 180.0));
                    sb.AppendLine(string.Format(Inv, ", PartPose.offsetAndRotation({0}F, {1}F, {2}F, {3}F, {4}F, {5}F));",
                        FormatFloat(jx), FormatFloat(jy), FormatFloat(jz),
                        FormatFloat(rx), FormatFloat(ry), FormatFloat(rz)));
                }
                else
                {
                    sb.AppendLine(string.Format(Inv, ", PartPose.offset({0}F, {1}F, {2}F));",
                        FormatFloat(jx), FormatFloat(jy), FormatFloat(jz)));
                }
                sb.AppendLine();
            }

            sb.AppendLine(string.Format("\t\treturn LayerDefinition.create(meshdefinition, {0}, {1});", geo.TextureWidth, geo.TextureHeight));
            sb.AppendLine("\t}");
            sb.AppendLine();

            sb.AppendLine("\t@Override");
            sb.AppendLine("\tpublic void setupAnim(Entity entity, float limbSwing, float limbSwingAmount, float ageInTicks, float netHeadYaw, float headPitch) {");
            sb.AppendLine("\t}");
            sb.AppendLine();
            sb.AppendLine("\t@Override");
            sb.AppendLine("\tpublic void renderToBuffer(PoseStack poseStack, VertexConsumer vertexConsumer, int packedLight, int packedOverlay, float red, float green, blue, alpha) {");
            foreach (var bone in geo.Bones)
            {
                if (string.IsNullOrEmpty(bone.Parent))
                {
                    sb.AppendLine(string.Format("\t\t{0}.render(poseStack, vertexConsumer, packedLight, packedOverlay, red, green, blue, alpha);", bone.Name));
                }
            }
            sb.AppendLine("\t}");
            sb.AppendLine("}");

            return sb.ToString();
        }

        private static string FormatFloat(float val)
        {
            if (val == (long)val)
                return ((long)val).ToString(Inv);
            return val.ToString("0.####", Inv);
        }
    }

    #region Lightweight JSON Parser
    public class JsonObject : Dictionary<string, object>
    {
        public string GetString(string key)
        {
            return ContainsKey(key) && this[key] != null ? this[key].ToString() : null;
        }
        public int GetInt(string key, int def)
        {
            if (!ContainsKey(key) || this[key] == null) return def;
            int v;
            return int.TryParse(this[key].ToString(), out v) ? v : def;
        }
        public float GetFloat(string key, float def)
        {
            if (!ContainsKey(key) || this[key] == null) return def;
            float v;
            return float.TryParse(this[key].ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out v) ? v : def;
        }
        public bool GetBool(string key, bool def)
        {
            if (!ContainsKey(key) || this[key] == null) return def;
            bool v;
            return bool.TryParse(this[key].ToString(), out v) ? v : def;
        }
        public JsonObject GetObject(string key)
        {
            return ContainsKey(key) ? this[key] as JsonObject : null;
        }
        public JsonArray GetArray(string key)
        {
            return ContainsKey(key) ? this[key] as JsonArray : null;
        }
    }

    public class JsonArray : List<object> { }

    public static class SimpleJson
    {
        public static object Parse(string json)
        {
            int index = 0;
            return ParseValue(json, ref index);
        }

        private static object ParseValue(string json, ref int index)
        {
            SkipWhitespace(json, ref index);
            if (index >= json.Length) return null;

            char c = json[index];
            if (c == '{') return ParseObject(json, ref index);
            if (c == '[') return ParseArray(json, ref index);
            if (c == '"') return ParseString(json, ref index);
            if (char.IsDigit(c) || c == '-') return ParseNumber(json, ref index);
            if (json.Substring(index).StartsWith("true")) { index += 4; return true; }
            if (json.Substring(index).StartsWith("false")) { index += 5; return false; }
            if (json.Substring(index).StartsWith("null")) { index += 4; return null; }

            return null;
        }

        private static JsonObject ParseObject(string json, ref int index)
        {
            var obj = new JsonObject();
            index++; // skip '{'

            while (index < json.Length)
            {
                SkipWhitespace(json, ref index);
                if (index >= json.Length || json[index] == '}') { index++; break; }

                string key = ParseString(json, ref index);
                SkipWhitespace(json, ref index);
                if (index < json.Length && json[index] == ':') index++; // skip ':'

                object val = ParseValue(json, ref index);
                obj[key] = val;

                SkipWhitespace(json, ref index);
                if (index < json.Length && json[index] == ',') index++;
                else if (index < json.Length && json[index] == '}') { index++; break; }
            }
            return obj;
        }

        private static JsonArray ParseArray(string json, ref int index)
        {
            var arr = new JsonArray();
            index++; // skip '['

            while (index < json.Length)
            {
                SkipWhitespace(json, ref index);
                if (index >= json.Length || json[index] == ']') { index++; break; }

                object val = ParseValue(json, ref index);
                arr.Add(val);

                SkipWhitespace(json, ref index);
                if (index < json.Length && json[index] == ',') index++;
                else if (index < json.Length && json[index] == ']') { index++; break; }
            }
            return arr;
        }

        private static string ParseString(string json, ref int index)
        {
            index++; // skip '"'
            var sb = new StringBuilder();
            while (index < json.Length)
            {
                char c = json[index++];
                if (c == '"') break;
                if (c == '\\' && index < json.Length)
                {
                    char esc = json[index++];
                    if (esc == 'n') sb.Append('\n');
                    else if (esc == 'r') sb.Append('\r');
                    else if (esc == 't') sb.Append('\t');
                    else sb.Append(esc);
                }
                else sb.Append(c);
            }
            return sb.ToString();
        }

        private static object ParseNumber(string json, ref int index)
        {
            int start = index;
            while (index < json.Length && (char.IsDigit(json[index]) || json[index] == '.' || json[index] == '-' || json[index] == 'e' || json[index] == 'E' || json[index] == '+'))
            {
                index++;
            }
            string numStr = json.Substring(start, index - start);
            float f;
            if (float.TryParse(numStr, NumberStyles.Float, CultureInfo.InvariantCulture, out f))
            {
                return f;
            }
            return numStr;
        }

        private static void SkipWhitespace(string json, ref int index)
        {
            while (index < json.Length && char.IsWhiteSpace(json[index])) index++;
        }
    }
    #endregion

    public class Program
    {
        public static int Main(string[] args)
        {
            Console.OutputEncoding = Encoding.UTF8;

            string inputPath = null;
            string outputPath = null;

            if (args.Length > 0 && (args[0] == "-h" || args[0] == "--help" || args[0] == "/?"))
            {
                PrintBanner();
                PrintUsage();
                return 0;
            }

            if (args.Length > 0)
            {
                inputPath = args[0].Trim('"', '\'', ' ');
                if (args.Length > 1 && !args[1].StartsWith("-"))
                {
                    outputPath = args[1].Trim('"', '\'', ' ');
                }
            }
            else
            {
                PrintBanner();
                Console.ForegroundColor = ConsoleColor.Cyan;
                Console.Write("Enter path to model file (or drag & drop file here): ");
                Console.ResetColor();

                string line = Console.ReadLine();
                if (string.IsNullOrEmpty(line))
                {
                    PrintUsage();
                    PauseIfInteractive();
                    return 0;
                }
                inputPath = line.Trim('"', '\'', ' ');
            }

            if (!File.Exists(inputPath))
            {
                Console.ForegroundColor = ConsoleColor.Red;
                Console.WriteLine("\n[ERROR] Input file not found: " + inputPath);
                Console.ResetColor();
                PauseIfInteractive();
                return 1;
            }

            try
            {
                string ext = Path.GetExtension(inputPath).ToLowerInvariant();
                string content = File.ReadAllText(inputPath, Encoding.UTF8);

                ModelGeometry model = null;
                bool targetBedrock = true;

                if (ext == ".java")
                {
                    Console.WriteLine("Parsing Java Entity Model (.java)...");
                    model = ModelParser.ParseJavaEntity(content);
                    targetBedrock = true;
                }
                else if (ext == ".jem" || ext == ".jpm")
                {
                    Console.WriteLine("Parsing OptiFine CEM Model (" + ext + ")...");
                    model = ModelParser.ParseOptiFineJem(content);
                    targetBedrock = true;
                }
                else if (ext == ".json")
                {
                    if (content.Contains("\"minecraft:geometry\""))
                    {
                        Console.WriteLine("Parsing Bedrock Geometry (.geo.json)...");
                        model = ModelParser.ParseBedrockGeoJson(content);
                        targetBedrock = false;
                    }
                    else if (content.Contains("\"elements\"") || content.Contains("\"parent\""))
                    {
                        Console.WriteLine("Parsing Java Block/Item Model (.json)...");
                        model = ModelParser.ParseJavaBlockJson(content);
                        targetBedrock = true;
                    }
                    else if (content.Contains("\"models\""))
                    {
                        Console.WriteLine("Parsing OptiFine JEM JSON...");
                        model = ModelParser.ParseOptiFineJem(content);
                        targetBedrock = true;
                    }
                    else
                    {
                        Console.WriteLine("Attempting general Bedrock JSON parse...");
                        model = ModelParser.ParseBedrockGeoJson(content);
                        targetBedrock = false;
                    }
                }
                else
                {
                    if (content.Contains("class") && content.Contains("EntityModel"))
                    {
                        model = ModelParser.ParseJavaEntity(content);
                        targetBedrock = true;
                    }
                    else
                    {
                        model = ModelParser.ParseBedrockGeoJson(content);
                        targetBedrock = false;
                    }
                }

                if (model == null || model.Bones.Count == 0)
                {
                    Console.ForegroundColor = ConsoleColor.Yellow;
                    Console.WriteLine("[WARN] No bones or elements detected in model!");
                    Console.ResetColor();
                }
                else
                {
                    int totalCubes = 0;
                    foreach (var b in model.Bones) totalCubes += b.Cubes.Count;
                    Console.ForegroundColor = ConsoleColor.Green;
                    Console.WriteLine(string.Format("[SUCCESS] Parsed {0} bone(s) with {1} cube(s).", model.Bones.Count, totalCubes));
                    Console.ResetColor();
                }

                string outputContent = "";

                if (targetBedrock)
                {
                    if (string.IsNullOrEmpty(outputPath))
                    {
                        string dir = Path.GetDirectoryName(inputPath);
                        string fname = Path.GetFileNameWithoutExtension(inputPath);
                        outputPath = Path.Combine(dir, fname + ".geo.json");
                    }
                    outputContent = ModelExporter.ExportBedrockGeoJson(model);
                    Console.WriteLine("Format: Minecraft Bedrock Geometry 1.12.0 (.geo.json)");
                }
                else
                {
                    if (string.IsNullOrEmpty(outputPath))
                    {
                        string dir = Path.GetDirectoryName(inputPath);
                        string fname = Path.GetFileNameWithoutExtension(inputPath);
                        if (fname.EndsWith(".geo")) fname = fname.Substring(0, fname.Length - 4);
                        outputPath = Path.Combine(dir, fname + ".java");
                    }
                    outputContent = ModelExporter.ExportJava117Entity(model);
                    Console.WriteLine("Format: Minecraft Java Entity 1.17+ (.java)");
                }

                string outDir = Path.GetDirectoryName(Path.GetFullPath(outputPath));
                if (!string.IsNullOrEmpty(outDir) && !Directory.Exists(outDir))
                {
                    Directory.CreateDirectory(outDir);
                }

                File.WriteAllText(outputPath, outputContent, new UTF8Encoding(false));

                Console.ForegroundColor = ConsoleColor.Green;
                Console.WriteLine("\n[DONE] Saved converted model to:");
                Console.WriteLine("  -> " + Path.GetFullPath(outputPath));
                Console.ResetColor();

                if (args.Length == 0)
                {
                    PauseIfInteractive();
                }
                return 0;
            }
            catch (Exception ex)
            {
                Console.ForegroundColor = ConsoleColor.Red;
                Console.WriteLine("\n[ERROR] Conversion failed: " + ex.Message);
                Console.ResetColor();
                PauseIfInteractive();
                return 1;
            }
        }

        private static void PrintBanner()
        {
            Console.WriteLine("==================================================================");
            Console.WriteLine("   Minecraft Model Converter (Java <-> Bedrock & OptiFine)       ");
            Console.WriteLine("          Precise Blockbench Mathematical Mapping                ");
            Console.WriteLine("==================================================================");
        }

        private static void PrintUsage()
        {
            Console.WriteLine("\nUsage: java2bedrock <input_file> [output_file]");
            Console.WriteLine();
            Console.WriteLine("Supported Conversions:");
            Console.WriteLine("  1. Java Entity (.java)            -> Bedrock Geometry (.geo.json)");
            Console.WriteLine("     Supports: Mojang 1.17+, Fabric/Yarn 1.17+, Forge 1.15-1.16, 1.12-1.14");
            Console.WriteLine("  2. OptiFine Entity (.jem / .jpm)  -> Bedrock Geometry (.geo.json)");
            Console.WriteLine("  3. Java Block/Item (.json)        -> Bedrock Geometry (.geo.json)");
            Console.WriteLine("  4. Bedrock Geometry (.geo.json)   -> Java Entity (.java)");
            Console.WriteLine();
            Console.WriteLine("Examples:");
            Console.WriteLine("  java2bedrock custom_creeper.java");
            Console.WriteLine("  java2bedrock custom_creeper.java output.geo.json");
            Console.WriteLine("  java2bedrock custom_model.geo.json custom_model.java");
            Console.WriteLine();
            Console.WriteLine("Tip: You can also drag & drop any file directly onto java2bedrock.bat!");
        }

        private static void PauseIfInteractive()
        {
            try
            {
                Console.WriteLine("\nPress any key to exit...");
                Console.ReadKey(true);
            }
            catch { }
        }
    }
}
