using System.Drawing;
using System.Drawing.Imaging;
using KAnimGui.Mcp.Animation;
using ONIStudio;
using ModelContextProtocol;
using Xunit;
using static ONIStudio.EditorScml;

public sealed class ActorReviewTests
{
    private static string Png(bool empty = false)
    {
        using var image = new Bitmap(6, 4);
        if (!empty)
        {
            image.SetPixel(2, 1, Color.FromArgb(1, Color.Red));
            image.SetPixel(4, 2, Color.Black);
        }
        using var bytes = new MemoryStream();
        image.Save(bytes, ImageFormat.Png);
        return "data:image/png;base64," + Convert.ToBase64String(bytes.ToArray());
    }

    private static AnimationSession Session(Draft clip)
    {
        var session = new AnimationSession(new StudioStorage(Path.GetTempPath()));
        session.Start(clip, false, false);
        return session;
    }

    [Fact]
    public void InspectSeparatesMirroredWorldPoseFromOriginalTrackAndMarkers()
    {
        var png = Png();
        var actor = new Actor("A", "dupe", "idle", 2, 12, referenceFrame: 1, x: 20, y: 3,
            scale: 200, mirrored: true, markers: [new("snapto_hand", 1, 8, [1, 0, 0, 1, 8, 6], 4, 3)]);
        var track = new TemplateTrack("old", "hand", "gloves", 8, [20, 10, 4, 8],
            [new(1, 5, 2, 30, 100, 100)], [-1, 0], [[1, 0, 0, 1, 10, 4]]);
        var clip = new Draft("demo", "duel", 24, 5, [
            new("body", png, [new(0, 3, 4, 90, 100, 80)], false, actorId: "A"),
            new("fore", png, [new(0, 1, 0, 0, 100, 50)], false, parent: "body", actorId: "A"),
            new("palm", png, [new(0, 0, 2, 0, 100, 100)], false, parent: "fore", asset: "replacement",
                actorId: "A", anchors: [new("wrist", 1, 2)], templateTrack: track)
        ], order: [new(0, [0, 1]), new(2, [1, 2, 0])], actors: [actor]);
        var session = Session(Blank("demo") with { additional = [clip] });
        var tools = new ActorReviewTools(session);
        var result = tools.Inspect("duel", [2, 0], ["palm"], "A");
        Assert.Equal(new[] { 2, 0 }, result.Frames.Select(f => f.Frame));
        var pose = Assert.Single(result.Frames[0].Layers);
        Assert.Equal(new[] { "fore", "body" }, pose.ParentChain);
        Assert.True(pose.Visible && pose.FlipX);
        Assert.Equal(40, pose.World.opacity);
        Assert.Equal(1, pose.DrawOrder);
        Assert.Equal("replacement", pose.SourceSprite);
        Assert.Equal(Assert.Single(new ActorTools(session).Anchors(["palm"], "duel").Items).AssetId, pose.AssetId);
        Assert.Equal((6, 4), (pose.Width, pose.Height));
        Assert.Equal(new ActorAlphaBounds(2, 1, 3, 2), pose.AlphaBounds);
        Assert.Equal(new double[] { 0, 2, 2, 0, 18, 13 }, pose.Matrix!.Select(v => Math.Round(v, 8)));
        var wrist = Assert.Single(pose.Anchors!);
        Assert.Equal(22, wrist.WorldX, 8);
        Assert.Equal(15, wrist.WorldY, 8);
        var reference = pose.Reference!;
        Assert.Equal(("old", 1, 8, 0), (reference.Asset, reference.MotionFrame, reference.SourceFrame, reference.DrawOrder));
        Assert.Equal(track.matrices[0], reference.OriginalMatrix);
        Assert.Equal(10, reference.World!.x);
        Assert.Equal(-30, reference.World.angle);
        var marker = Assert.Single(Assert.Single(result.Frames[0].Actors).Markers!);
        Assert.Equal((4d, 3d, 12d, 9d), (marker.X, marker.Y, marker.WorldX, marker.WorldY));
        var missing = Assert.Single(result.Frames[1].Layers);
        Assert.False(missing.Visible);
        Assert.Equal(-1, missing.DrawOrder);
        Assert.Null(missing.Reference!.OriginalMatrix);
        Assert.Empty(Assert.Single(result.Frames[1].Actors).Markers!);
        Assert.Same(clip, Assert.Single(session.Current.additional!));
        Assert.Equal(0, session.Inspect(false).UndoCount);
    }

    [Fact]
    public void ConnectionsReportNormalizedPeaksAndSplitAcrossInvisibleOrPassingFrames()
    {
        var png = Png();
        var offsets = new[] { 20, 2, 5, 3, 4, 7, 1, 0, 8, 20 };
        var clip = new Draft("demo", "duel", 24, 10, [
            new("head", png, [], false, actorId: "A", anchors: [new("socket", 2, 0, "template")]),
            new("hair", png, offsets.Select((d, f) => new Key(f, 3 + d, 0, 0, 100, f == 8 ? 0 : 100)).ToArray(),
                false, actorId: "A", anchors: [new("root", -1, 0)]),
            new("other", png, [], false, actorId: "B", anchors: [new("root", 0, 0, "estimated")])
        ], order: [new(4, [0, 2]), new(5, [0, 1, 2])], actors: [
            new("A", "dupe", "idle", 10, 24, x: 17, scale: 200, mirrored: true),
            new("B", "dupe", "idle", 10, 24)
        ]);
        var tools = new ActorReviewTools(Session(clip));
        var report = tools.ValidateConnections([
            new("head", "socket", "hair", "root", StartFrame: 1, EndFrame: 8),
            new("head", "socket", "other", "root", StartFrame: 3, EndFrame: 4),
            new("other", "absent", "hair", "root", EndFrame: 0)
        ]);
        Assert.Equal((6, 5, 3, 2, 4), (report.Checked, report.Unchecked, report.Uncalibrated, report.Invisible, report.Failed));
        Assert.Equal(2, report.IssueCount);
        Assert.Equal((5, 5, 5), (report.Issues[0].StartFrame, report.Issues[0].EndFrame, report.Issues[0].Worst.Frame));
        var issue = report.Issues[1];
        Assert.Equal(("A", "head", "hair", 1, 3), (issue.ActorId, issue.ParentLayer, issue.ChildLayer, issue.StartFrame, issue.EndFrame));
        Assert.Equal((2, 5d, 10d), (issue.Worst.Frame, issue.Worst.Distance, issue.Worst.WorldDistance));
        Assert.Equal(7, report.Pairs[0].Worst!.Distance);
        Assert.Equal("estimated", report.Pairs[1].MountSource);
        Assert.Null(report.Pairs[2].ParentSource);
        Assert.Null(report.Pairs[2].Worst);
    }

    [Fact]
    public void ContactIsOnlyCheckedInRequestedIntervalAndHiddenOrEmptySpritesAreUnchecked()
    {
        var png = Png();
        Anchor[] points = [new("contact", 1, 0)];
        var clip = new Draft("demo", "duel", 24, 3, [
            new("a", png, [], false, actorId: "A", anchors: points),
            new("b", png, [new(0, 10, 0, 0, 100, 100), new(1, 0, 0, 0, 100, 100), new(2, 10, 0, 0, 100, 100)],
                false, actorId: "B", anchors: points),
            new("empty", Png(empty: true), [], false, anchors: points)
        ], actors: [new("A", "dupe", "idle", 3, 24), new("B", "dupe", "idle", 3, 24, x: 2, mirrored: true)]);
        var session = Session(clip);
        var tools = new ActorReviewTools(session);
        var pair = new ActorConnectionPair("a", "contact", "b", "contact", Tolerance: 0, StartFrame: 1, EndFrame: 1);
        var report = tools.ValidateConnections([pair, pair with { ChildLayer = "empty" }]);
        Assert.Equal((1, 1, 0), (report.Checked, report.Invisible, report.Failed));
        Assert.Equal("B", report.Pairs[0].ChildActorId);
        Assert.Equal(0, report.Pairs[0].Worst!.WorldDistance);
        Assert.Empty(report.Issues);
        new ActorTools(session).Transform("B", hidden: true);
        Assert.Equal(1, tools.ValidateConnections([pair]).Invisible);
        var pose = Assert.Single(Assert.Single(tools.Inspect(actorId: "B", include: ["matrix"]).Frames).Layers);
        Assert.True(pose.Hidden);
        Assert.False(pose.Visible);
        Assert.NotNull(pose.Matrix);
        Assert.Null(pose.Anchors);
    }

    [Fact]
    public void TruncatedReportStillCountsAllRunsAndKeepsLargestPeaks()
    {
        var png = Png();
        var keys = Enumerable.Range(0, 130).Select(f => new Key(f, f % 2 == 0 ? 0 : f + 1, 0, 0, 100, 100)).ToArray();
        var clip = new Draft("demo", "idle", 24, 130, [
            new("a", png, [], false, anchors: [new("end", 0, 0)]),
            new("b", png, keys, false, anchors: [new("start", 0, 0)])
        ]);
        var report = new ActorReviewTools(Session(clip)).ValidateConnections([new("a", "end", "b", "start")]);
        Assert.True(report.Truncated);
        Assert.Equal((130, 65, 65, 64), (report.Checked, report.Failed, report.IssueCount, report.Issues.Length));
        Assert.Equal(129, report.Issues[0].Worst.Frame);
        Assert.Equal(3, report.Issues[^1].Worst.Frame);
    }

    [Fact]
    public void InvalidQueriesFailInsteadOfReportingCleanResults()
    {
        var tools = new ActorReviewTools(Session(new("demo", "idle", 24, 2, [new("a", Png(), [], false)])));
        var pair = new ActorConnectionPair("a", "point", "a", "point");
        Assert.Throws<McpException>(() => tools.Inspect(frames: [2]));
        Assert.Throws<McpException>(() => tools.Inspect(layers: ["missing"]));
        Assert.Throws<McpException>(() => tools.Inspect(actorId: "missing"));
        Assert.Throws<McpException>(() => tools.Inspect(space: "local"));
        Assert.Throws<McpException>(() => tools.Inspect(include: ["bad"]));
        Assert.Throws<McpException>(() => tools.ValidateConnections([]));
        Assert.Throws<McpException>(() => tools.ValidateConnections([pair with { Tolerance = double.NaN }]));
        Assert.Throws<McpException>(() => tools.ValidateConnections([pair with { StartFrame = 1, EndFrame = 0 }]));
        Assert.Throws<McpException>(() => tools.ValidateConnections([pair with { ChildLayer = "missing" }]));
        Assert.Throws<OperationCanceledException>(() => tools.ValidateConnections([pair], cancellationToken: new(true)));
    }
}
